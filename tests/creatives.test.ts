import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { addMember, bootstrapOrg, ctxOf, freshDb, PASSWORD } from "./helpers";
import { hashPassword } from "@/server/security/password";
import { ensureSystemRoles, getSystemRoleId } from "@/server/modules/rbac/sync";
import { organizations, userRoles, users } from "@/server/db/schema";
import { createFakeAi } from "./fake-ai";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { setAiFetch } from "@/server/modules/ai/providers/types";
import { listModels, testProvider, updateModel, upsertProvider } from "@/server/modules/ai/config";
import { runWorkerOnce } from "@/server/modules/ai/jobs";
import { createCompany, setCompanyStatus, upsertBrand } from "@/server/modules/companies/service";
import {
  cancelCreativeRequest,
  createCreativeRequest,
  estimateCreativeRequest,
  getCreativeRequest,
  listCreativeRequests,
  listStudioCompanies,
  retryCreativeRequest,
} from "@/server/modules/creatives/requests";
import {
  attachMedia,
  getCreative,
  manualComplianceReview,
  restoreVersion,
  runCompliance,
  updateCreative,
} from "@/server/modules/creatives/variations";
import { submitForApproval } from "@/server/modules/approvals/service";
import { deleteMedia, getMediaFile, listMedia, updateMedia, uploadMedia, uploadMediaVersion } from "@/server/modules/media/service";
import { renderToSize } from "@/server/modules/creatives/imaging";
import { displayUrl, imagePrompt, INFOAD_LAYOUTS, markedText, pickInfoLayout, posterSubline, splitHighlights } from "@/server/modules/creatives/generation";
import { S3Driver } from "@/server/modules/storage";
import { aiGenerationJobs, aiUsageRecords, creativeVariations, mediaLibrary, notifications } from "@/server/db/schema";

let db: Db;
let ai: ReturnType<typeof createFakeAi>;
let owner: AuthContext;
let a: string;
let b: string;

async function drain() {
  for (let i = 0; i < 30; i++) {
    // Make backed-off retries runnable immediately.
    await db.update(aiGenerationJobs).set({ runAfter: new Date(Date.now() - 1000) }).where(eq(aiGenerationJobs.status, "queued"));
    if ((await runWorkerOnce("test-worker", 50)) === 0) return;
  }
}

async function png(width: number, height: number, color = "#cc3344") {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
}
function file(buf: Buffer, name: string, type = "image/png") {
  return new File([new Uint8Array(buf)], name, { type });
}

beforeEach(async () => {
  db = await freshDb();
  ai = createFakeAi();
  setAiFetch(ai.fetchImpl as never);
  ({ owner } = await bootstrapOrg());
  a = (await createCompany(owner, { name: "Complete Homecare Ohio", industry: "Home care", website: "https://ohio.example.com" })).id;
  b = (await createCompany(owner, { name: "Complete Homecare Texas", industry: "Home care", website: "https://texas.example.com" })).id;
  await upsertBrand(owner, a, { primaryColor: "#123456", disclaimers: "Licensed in OH." });
  await upsertProvider(owner, { providerKey: "openai", apiKey: "sk-test-openai-1234", isDefault: true, defaultModels: { text: "gpt-test-1", image: "gpt-image-test", analysis: "gpt-test-1" } });
  await testProvider(owner, "openai");
});
afterEach(() => setAiFetch(undefined));

const base = { prompt: "Lead-generation creatives for family caregivers", creativeType: "static_image" as const, styles: ["Professional" as const], variations: 2 };

describe("bulk multi-company generation", () => {
  it("estimates, then generates company-specific creatives in every size", async () => {
    const m = (await listModels(owner, "openai")).find((x) => x.modelId === "gpt-image-test")!;
    await updateModel(owner, m.id, { imagePrice: 0.04 });
    const input = { ...base, companyIds: [a, b], sizes: ["1080x1080", "1080x1350", "1200x628"] };

    const est = await estimateCreativeRequest(owner, input);
    // 2 companies × 2 variations × 3 different aspect buckets
    expect(est.plan).toMatchObject({ companies: 2, variations: 4, textCalls: 2, imageCalls: 12, files: 12 });
    expect(est.estimate.imageCostUsd).toBeCloseTo(0.48);
    expect(ai.calls.length).toBe(1); // only the model discovery call; estimate calls nothing

    const { id } = await createCreativeRequest(owner, input);
    expect((await getCreativeRequest(owner, id)).status).toBe("queued");
    await drain();

    const r = await getCreativeRequest(owner, id);
    expect(r.status).toBe("completed");
    expect(r.counts).toMatchObject({ companies: 2, variations: 4, completed: 4, failed: 0 });
    const ohio = r.companies.find((c) => c.companyId === a)!;
    const texas = r.companies.find((c) => c.companyId === b)!;
    expect(ohio.adaptedPrompt).toContain("Ohio");
    expect(ohio.variations[0]!.headline).toContain("Ohio");
    expect(texas.variations[0]!.headline).toContain("Texas");
    // Each company's copy call carried only its own profile.
    const copyCalls = ai.calls.filter((c) => c.path === "/v1/chat/completions");
    expect(copyCalls).toHaveLength(2);
    expect(copyCalls.filter((c) => JSON.stringify(c.body).includes("Licensed in OH."))).toHaveLength(1);

    const v = ohio.variations[0]!;
    expect(v.currentVersionNo).toBe(1);
    expect(v.assets.map((x) => x.sizeKey).sort()).toEqual(["1080x1080", "1080x1350", "1200x628"]);
    for (const asset of v.assets) {
      const f = await getMediaFile(owner, asset.mediaId);
      const meta = await sharp(f.data).metadata();
      expect([meta.width, meta.height]).toEqual([asset.width, asset.height]);
      expect(f.mimeType).toBe("image/jpeg");
    }
    const imageCalls = ai.calls.filter((c) => c.path === "/v1/images/generations");
    expect(imageCalls).toHaveLength(12);
    // The request's quality setting reaches the image model, not only the copy model.
    expect(imageCalls.every((c) => c.body!.quality === "medium")).toBe(true);
    const lib = await listMedia(owner, { source: "ai_generated" });
    expect(lib.total).toBe(12);
    const usage = await db.select().from(aiUsageRecords).where(eq(aiUsageRecords.taskType, "creative_image"));
    expect(usage).toHaveLength(12);
    expect(usage.every((u) => u.jobId && u.costUsd === 0.04)).toBe(true);
    const notes = await db.select().from(notifications).where(eq(notifications.type, "creatives.request_finished"));
    expect(notes).toHaveLength(1);
  });

  it("rejects unavailable types, missing sizes, oversized requests and inactive companies", async () => {
    await expect(createCreativeRequest(owner, { ...base, companyIds: [a], creativeType: "video" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(createCreativeRequest(owner, { ...base, companyIds: [a], sizes: [] })).rejects.toMatchObject({ name: "ZodError" });
    const c = (await createCompany(owner, { name: "Complete Homecare Georgia" })).id;
    // 3 companies × 10 variations × 10 cards = 300 images > 200 cap
    await expect(
      createCreativeRequest(owner, { ...base, companyIds: [a, b, c], variations: 10, creativeType: "carousel", cards: 10, sizes: ["1080x1080"] }),
    ).rejects.toMatchObject({ code: "bad_request", message: expect.stringContaining("300 images") });
    await setCompanyStatus(owner, b, "inactive");
    await expect(createCreativeRequest(owner, { ...base, companyIds: [b], sizes: ["1080x1080"] })).rejects.toMatchObject({ code: "bad_request" });
    await expect(createCreativeRequest(owner, { ...base, companyIds: [a], sizes: [{ width: 4000, height: 200 }] })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("generates carousels with square cards only and copy-only types without images", async () => {
    const { id } = await createCreativeRequest(owner, { ...base, companyIds: [a], variations: 1, creativeType: "carousel", cards: 3, sizes: ["1080x1080", "1080x1920"] });
    const { id: id2 } = await createCreativeRequest(owner, { ...base, companyIds: [b], creativeType: "ad_copy" });
    await drain();
    const v = (await getCreativeRequest(owner, id)).companies[0]!.variations[0]!;
    expect(v.cards).toHaveLength(3);
    expect(v.assets.map((x) => `${x.role}:${x.sizeKey}`).sort()).toEqual(["card_1:1080x1080", "card_2:1080x1080", "card_3:1080x1080"]);
    const copy = (await getCreativeRequest(owner, id2)).companies[0]!.variations;
    expect(copy).toHaveLength(2);
    expect(copy.every((x) => x.generationStatus === "completed" && x.currentVersionNo === 1 && x.assets.length === 0)).toBe(true);
  });

  it("retries transient image failures, marks exhausted ones failed, and can retry the request", async () => {
    ai.state.imageFailures = 100;
    const { id } = await createCreativeRequest(owner, { ...base, companyIds: [a], variations: 1, sizes: ["1080x1080"] });
    await drain();
    let r = await getCreativeRequest(owner, id);
    expect(r.status).toBe("failed");
    const v = r.companies[0]!.variations[0]!;
    expect(v.generationStatus).toBe("failed");
    expect(v.generationError).toMatch(/overloaded/i);
    ai.state.imageFailures = 0;
    expect(await retryCreativeRequest(owner, id)).toEqual({ requeued: 1 });
    await drain();
    r = await getCreativeRequest(owner, id);
    expect(r.status).toBe("completed");
  });

  it("builds a greeting poster prompt with the headline and a supporting line", async () => {
    const { id } = await createCreativeRequest(owner, { ...base, companyIds: [a], variations: 1, sizes: ["1080x1350"], textInImage: "poster" });
    await drain();
    const r = await getCreativeRequest(owner, id);
    expect(r.status).toBe("completed");
    const v = r.companies[0]!.variations[0]!;
    const call = ai.calls.find((c) => c.path === "/v1/images/generations")!;
    const prompt = String(call.body!.prompt);
    expect(prompt).toContain("greeting / announcement poster");
    expect(prompt).toContain(`"${v.headline}"`);
    expect(prompt).toMatch(/supporting line .*spelled exactly: ".+"/);
    expect(prompt).not.toContain("Do not render any text");
    // The copy model is told the description is printed on the poster, so it must address the audience.
    const copyCall = ai.calls.find((c) => c.path === "/v1/chat/completions")!;
    expect(JSON.stringify(copyCall.body)).toContain("spoken directly to the audience");
    expect(posterSubline("Short line. Second sentence.", "ignored")).toBe("Short line.");
    expect(posterSubline("", "x ".repeat(100)).length).toBeLessThanOrEqual(121);
  });

  it("builds an info ad prompt with contact details from the profile and an extra line", async () => {
    const pa = (await createCompany(owner, { name: "Complete Homecare PA", industry: "Home care", website: "https://www.completehomecarepa.com/", primaryContactPhone: "(215) 714-8062", primaryContactEmail: "intake@completehomecarepa.com" })).id;
    const { id } = await createCreativeRequest(owner, { ...base, companyIds: [pa], variations: 1, sizes: ["1080x1080"], textInImage: "infoad", extraLine: "Harrisburg (717) 745-5529 · Pittsburgh (412) 239-7099" });
    await drain();
    const r = await getCreativeRequest(owner, id);
    expect(r.status).toBe("completed");
    const prompt = String(ai.calls.find((c) => c.path === "/v1/images/generations")!.body!.prompt);
    expect(prompt).toContain("info-style lead ad");
    expect(prompt).toContain('"(215) 714-8062"');
    expect(prompt).toContain('"intake@completehomecarepa.com"');
    expect(prompt).toContain('"www.completehomecarepa.com"');
    expect(prompt).toContain('"Harrisburg (717) 745-5529 · Pittsburgh (412) 239-7099"');
    expect(prompt).toContain("Check Your Eligibility");
    expect(prompt).toContain("Do NOT draw any logo");
    const copyCall = ai.calls.find((c) => c.path === "/v1/chat/completions")!;
    expect(JSON.stringify(copyCall.body)).toContain("info-style lead ads");
  });

  it("rotates info ad layouts across variations and regenerations", () => {
    const req = "6b1f0a52-6f43-4b8e-9c1b-1a2b3c4d5e6f";
    const n = INFOAD_LAYOUTS.length;
    expect(n).toBeGreaterThanOrEqual(5);
    const firstRun = Array.from({ length: n }, (_, i) => pickInfoLayout(req, i + 1, 0));
    expect(new Set(firstRun).size).toBe(n); // every variation of a request gets its own layout
    expect(pickInfoLayout(req, 1, 1)).not.toBe(pickInfoLayout(req, 1, 0)); // regenerating moves to another layout
    const opts = { textInImage: "infoad", styles: [], sizes: [], variations: 1, quality: "high", useBrandGuidelines: true, overlayLogo: true, autoCompliance: false, submitForApproval: false, creativeType: "static_image" } as unknown as Parameters<typeof imagePrompt>[0];
    const prompts = INFOAD_LAYOUTS.map((_, i) =>
      imagePrompt(opts, "Complete Homecare PA", "Home care", ["#08509C"], 'Caregiver and senior.\n\nHighlights: pill="switch" banner="today"', "Want to switch?", true, "Call us today", { phone: "(215) 714-8062", email: "a@b.com", website: "https://b.com" }, i),
    );
    expect(new Set(prompts).size).toBe(n);
    for (const p of prompts) {
      for (const must of ['"Want to switch?"', '"switch"', '"Call us today"', '"today"', "(215) 714-8062", "a@b.com", "b.com", "Check Your Eligibility", "Do NOT draw any logo"]) expect(p).toContain(must);
      expect(p).not.toContain("Highlights:");
      expect(p).not.toMatch(/\n- \n/);
    }
    expect(new Set(INFOAD_LAYOUTS.map((l) => l.logo))).toEqual(new Set(["top-left", "top-center"]));
  });

  it("parses highlight markers for info ads", () => {
    expect(markedText("Want to [switch agencies] today?", "[", "]")).toEqual({ plain: "Want to switch agencies today?", marked: "switch agencies" });
    expect(markedText("Keep your caregiver, {switch with confidence}.", "{", "}")).toEqual({ plain: "Keep your caregiver, switch with confidence.", marked: "switch with confidence" });
    expect(markedText("No markers here", "[", "]")).toEqual({ plain: "No markers here", marked: "" });
    expect(splitHighlights('Caregiver hugging a senior.\n\nHighlights: pill="switch" banner="today"')).toEqual({ visual: "Caregiver hugging a senior.", pill: "switch", banner: "today" });
    expect(splitHighlights("Just a visual")).toEqual({ visual: "Just a visual", pill: "", banner: "" });
    expect(displayUrl("https://www.example.com/")).toBe("www.example.com");
  });

  it("cancels queued work", async () => {
    const { id } = await createCreativeRequest(owner, { ...base, companyIds: [a, b], sizes: ["1080x1080"] });
    await cancelCreativeRequest(owner, id);
    await drain();
    const r = await getCreativeRequest(owner, id);
    expect(r.status).toBe("cancelled");
    expect(r.companies.every((c) => c.status === "cancelled")).toBe(true);
    expect(ai.calls.filter((c) => c.path === "/v1/chat/completions")).toHaveLength(0);
  });

  it("redesigns a library image with the image edit endpoint", async () => {
    const src = await uploadMedia(owner, { companyId: a }, file(await png(400, 400), "source.png"));
    const { id } = await createCreativeRequest(owner, { ...base, companyIds: [a, b], variations: 1, creativeType: "redesign", sourceMediaId: src.id, sizes: ["1080x1080"], quality: "high" });
    await drain();
    expect((await getCreativeRequest(owner, id)).status).toBe("completed");
    const edits = ai.calls.filter((c) => c.path === "/v1/images/edits");
    expect(edits).toHaveLength(2);
    expect(edits[0]!.body).toMatchObject({ hasImage: true, size: "1024x1024", quality: "high" });
  });
});

describe("tenant isolation", () => {
  it("scopes requests, creatives and media to the user's companies", async () => {
    const { id } = await createCreativeRequest(owner, { ...base, companyIds: [a, b], variations: 1, sizes: ["1080x1080"] });
    await drain();
    const mm = await addMember(db, owner, "mm@example.test", "marketing_manager", [{ companyId: a }]);
    const r = await getCreativeRequest(mm, id);
    expect(r.companies.map((c) => c.companyId)).toEqual([a]);
    expect((await listCreativeRequests(mm))[0]!.counts.variations).toBe(1);
    expect((await listStudioCompanies(mm)).map((c) => c.id)).toEqual([a]);
    const full = await getCreativeRequest(owner, id);
    const bVar = full.companies.find((c) => c.companyId === b)!.variations[0]!;
    await expect(getCreative(mm, bVar.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(getMediaFile(mm, bVar.assets[0]!.mediaId)).rejects.toMatchObject({ code: "not_found" });
    expect((await listMedia(mm)).items.every((m) => m.companyId === a)).toBe(true);
    await expect(createCreativeRequest(mm, { ...base, companyIds: [a, b], sizes: ["1080x1080"] })).rejects.toMatchObject({ code: "not_found" });
    const [org] = await db.insert(organizations).values({ name: "Rival", slug: "rival" }).returning();
    await ensureSystemRoles(db, org!.id);
    const [u] = await db.insert(users).values({ organizationId: org!.id, email: "rival@example.test", name: "Rival", status: "active", passwordHash: await hashPassword(PASSWORD) }).returning();
    await db.insert(userRoles).values({ userId: u!.id, roleId: await getSystemRoleId(db, org!.id, "super_admin") });
    const rival = ctxOf(u!);
    await expect(getCreativeRequest(rival, id)).rejects.toMatchObject({ code: "not_found" });
    await expect(getCreative(rival, bVar.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await listMedia(rival)).total).toBe(0);
  });
});

describe("creative versions, compliance and approval assignment", () => {
  async function oneCreative() {
    const { id } = await createCreativeRequest(owner, { ...base, companyIds: [a], variations: 1, sizes: ["1080x1080"] });
    await drain();
    return (await getCreativeRequest(owner, id)).companies[0]!.variations[0]!;
  }

  it("edits create versions, carry images, and reset approval", async () => {
    const v = await oneCreative();
    await db.update(creativeVariations).set({ approvalStatus: "approved" }).where(eq(creativeVariations.id, v.id));
    const edited = await updateCreative(owner, v.id, { headline: "New headline", changeNote: "Tighter" });
    expect(edited.currentVersionNo).toBe(2);
    expect(edited.approvalStatus).toBe("pending");
    expect(edited.assets).toHaveLength(1);
    expect(edited.versions.map((x) => x.versionNo)).toEqual([2, 1]);
    const restored = await restoreVersion(owner, v.id, 1);
    expect(restored.currentVersionNo).toBe(3);
    expect(restored.headline).toBe(v.headline);

    const up = await uploadMedia(owner, { companyId: a, tags: ["Hero"] }, file(await png(1080, 1080), "hero.png"));
    const att = await attachMedia(owner, v.id, { mediaId: up.id });
    expect(att.assets.find((x) => x.sizeKey === "1080x1080")!.mediaId).toBe(up.id);
    await expect(deleteMedia(owner, up.id)).rejects.toMatchObject({ code: "conflict" });
    const bMedia = await uploadMedia(owner, { companyId: b }, file(await png(100, 100), "b.png"));
    await expect(attachMedia(owner, v.id, { mediaId: bMedia.id })).rejects.toMatchObject({ code: "bad_request" });
  });

  it("stores AI and manual compliance results for the current version", async () => {
    const v = await oneCreative();
    const r = await runCompliance(owner, v.id);
    expect(r.compliance.ai).toMatchObject({ status: "needs_review", versionNo: 1 });
    expect(r.disclaimer).toMatch(/advisory/i);
    const m = await manualComplianceReview(owner, v.id, { status: "pass", note: "Checked claims manually" });
    expect(m.compliance.manual).toMatchObject({ status: "pass", versionNo: 1 });
  });

  it("only assigns eligible approvers and notifies them", async () => {
    const v = await oneCreative();
    const appr = await addMember(db, owner, "appr@example.test", "approver", [{ companyId: a, isApprover: true }]);
    const outsider = await addMember(db, owner, "out@example.test", "approver", [{ companyId: b }]);
    await expect(submitForApproval(owner, v.id, { approverId: outsider.userId })).rejects.toMatchObject({ code: "bad_request" });
    const res = await submitForApproval(owner, v.id, { approverId: appr.userId });
    expect(res).toMatchObject({ approvalStatus: "pending", assignments: [{ assigneeId: appr.userId, status: "pending" }] });
    const [n] = await db.select().from(notifications).where(and(eq(notifications.userId, appr.userId), eq(notifications.type, "approvals.assigned")));
    expect(n).toBeTruthy();
  });

  it("auto-submits to the company's flagged approver when requested", async () => {
    const appr = await addMember(db, owner, "appr@example.test", "approver", [{ companyId: a, isApprover: true }]);
    const { id } = await createCreativeRequest(owner, { ...base, companyIds: [a], variations: 1, sizes: ["1080x1080"], submitForApproval: true, autoCompliance: true });
    await drain();
    const v = (await getCreativeRequest(owner, id)).companies[0]!.variations[0]!;
    expect(v).toMatchObject({ approvalStatus: "pending", assignedApproverId: appr.userId });
    expect(v.compliance.ai?.status).toBe("needs_review");
  });
});

describe("media library", () => {
  it("sniffs types, strips metadata, versions, tags, filters and deletes", async () => {
    const withExif = await sharp(await png(50, 40)).jpeg().withExif({ IFD0: { Copyright: "secret-gps-owner" } }).toBuffer();
    const m = await uploadMedia(owner, { companyId: a, tags: ["Summer", "summer"] }, file(withExif, "photo.png", "image/png"));
    expect(m).toMatchObject({ mimeType: "image/jpeg", width: 50, height: 40, tags: ["summer"], source: "uploaded" });
    const stored = await getMediaFile(owner, m.id);
    expect(stored.data.includes(Buffer.from("secret-gps-owner"))).toBe(false);

    await expect(uploadMedia(owner, { companyId: a }, file(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "x.svg", "image/svg+xml"))).rejects.toMatchObject({ code: "bad_request" });
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(32)]);
    const vid = await uploadMedia(owner, { companyId: b }, file(mp4, "clip.mp4", "video/mp4"));
    expect(vid.kind).toBe("video");

    const v2 = await uploadMediaVersion(owner, m.id, file(await png(60, 60), "photo-v2.png"));
    expect(v2.versionNo).toBe(2);
    const list = await listMedia(owner, {});
    expect(list.items.map((x) => x.id).sort()).toEqual([v2.id, vid.id].sort()); // latest versions only
    expect((await listMedia(owner, { tag: "summer" })).items.map((x) => x.id)).toEqual([v2.id]);
    expect((await listMedia(owner, { kind: "video" })).total).toBe(1);
    expect((await listMedia(owner, { q: "clip" })).total).toBe(1);
    expect((await listMedia(owner, { status: "unused" })).total).toBe(2);

    const renamed = await updateMedia(owner, vid.id, { filename: "intro.mp4", tags: ["intro"] });
    expect(renamed.filename).toBe("intro.mp4");
    await expect(updateMedia(owner, vid.id, { filename: "../evil" })).rejects.toMatchObject({ name: "ZodError" });
    await deleteMedia(owner, vid.id);
    expect((await listMedia(owner, { kind: "video" })).total).toBe(0);
    const [row] = await db.select().from(mediaLibrary).where(eq(mediaLibrary.id, vid.id));
    expect(row!.deletedAt).not.toBeNull();

    const analyst = await addMember(db, owner, "an@example.test", "analyst", [{ companyId: a }]);
    await expect(uploadMedia(analyst, { companyId: a }, file(await png(10, 10), "a.png"))).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("imaging and S3 driver", () => {
  it("renders exact sizes with a logo overlay", async () => {
    const out = await renderToSize(await png(1024, 1536), 1080, 1920, await png(300, 100, "#ffffff"));
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([1080, 1920, "jpeg"]);
  });

  it("places a poster logo top-center and an ad logo bottom-right", async () => {
    const pixel = async (buf: Buffer, x: number, y: number) => {
      const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
      const i = (y * info.width + x) * info.channels;
      return [data[i]!, data[i + 1]!, data[i + 2]!];
    };
    const white = (p: number[]) => p.every((c) => c > 230);
    const base = await png(1024, 1024, "#cc3344");
    const logo = await png(300, 100, "#ffffff");
    const poster = await renderToSize(base, 1080, 1080, logo, "top-center");
    expect(white(await pixel(poster, 540, 90))).toBe(true); // logo sits at the top center
    expect(white(await pixel(poster, 1000, 1000))).toBe(false);
    const ad = await renderToSize(base, 1080, 1080, logo);
    expect(white(await pixel(ad, 540, 90))).toBe(false);
    expect(white(await pixel(ad, 1000, 1010))).toBe(true); // default: bottom-right
    const info = await renderToSize(base, 1080, 1080, logo, "top-left");
    expect(white(await pixel(info, 120, 80))).toBe(true); // info ads: top-left
    expect(white(await pixel(info, 600, 300))).toBe(false); // soft glow only around the logo, the photo stays visible
    expect(white(await pixel(info, 1000, 1010))).toBe(false);
  });

  it("puts, gets and deletes private objects against an S3-compatible endpoint", async () => {
    const objects = new Map<string, { body: Buffer; type: string; sse?: string }>();
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const key = decodeURIComponent(req.url!.split("?")[0]!);
        if (req.method === "PUT") {
          objects.set(key, { body: Buffer.concat(chunks), type: String(req.headers["content-type"]), sse: req.headers["x-amz-server-side-encryption"] as string });
          res.writeHead(200, { ETag: '"x"' }).end();
        } else if (req.method === "GET") {
          const o = objects.get(key);
          if (!o) res.writeHead(404, { "Content-Type": "application/xml" }).end("<Error><Code>NoSuchKey</Code><Message>no</Message></Error>");
          else res.writeHead(200, { "Content-Type": o.type, "Content-Length": o.body.length }).end(o.body);
        } else if (req.method === "DELETE") {
          objects.delete(key);
          res.writeHead(204).end();
        } else res.writeHead(405).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    try {
      const d = new S3Driver("bucket", "apex", "AES256", { region: "us-east-1", endpoint: `http://127.0.0.1:${port}`, forcePathStyle: true, credentials: { accessKeyId: "test", secretAccessKey: "test" } });
      await d.put("org/1/a.png", Buffer.from("hello"), "image/png");
      const stored = objects.get("/bucket/apex/org/1/a.png")!;
      expect(stored).toMatchObject({ type: "image/png", sse: "AES256" });
      expect((await d.get("org/1/a.png"))!.toString()).toBe("hello");
      expect(await d.get("org/1/missing.png")).toBeNull();
      await d.delete("org/1/a.png");
      expect(objects.size).toBe(0);
      await expect(d.put("../escape", Buffer.from("x"), "text/plain")).rejects.toThrow(/Invalid storage key/);
    } finally {
      server.close();
    }
  });
});
