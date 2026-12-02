import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { addMember, bootstrapOrg, freshDb } from "./helpers";
import { createFakeAi } from "./fake-ai";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { setAiFetch } from "@/server/modules/ai/providers/types";
import { testProvider, upsertProvider } from "@/server/modules/ai/config";
import { runWorkerOnce } from "@/server/modules/ai/jobs";
import { createCompany } from "@/server/modules/companies/service";
import { createCreativeRequest, getCreativeRequest } from "@/server/modules/creatives/requests";
import { decide, getApprovalState, listApprovals, submitForApproval } from "@/server/modules/approvals/service";
import { processApprovalDeadlines } from "@/server/modules/approvals/reminders";
import { purgeDeletedMedia } from "@/server/modules/media/purge";
import { deleteMedia, storeMedia } from "@/server/modules/media/service";
import { storage } from "@/server/modules/storage";
import { createWorkflow, listRuns } from "@/server/modules/automation/service";
import { setEmailSender } from "@/server/modules/email/service";
import { aiGenerationJobs, auditLogs, creativeAssets, mediaLibrary, notifications } from "@/server/db/schema";

let db: Db;
let owner: AuthContext;
let cm: AuthContext;
let appr: AuthContext;
let a: string;

async function drain() {
  for (let i = 0; i < 30; i++) {
    await db.update(aiGenerationJobs).set({ runAfter: new Date(Date.now() - 1000) }).where(eq(aiGenerationJobs.status, "queued"));
    if ((await runWorkerOnce("t", 50)) === 0) return;
  }
}

async function makeCreative() {
  const { id } = await createCreativeRequest(cm, { prompt: "Lead-generation creatives for caregivers", companyIds: [a], creativeType: "static_image", variations: 1, sizes: ["1080x1080"] });
  await drain();
  return (await getCreativeRequest(cm, id)).companies[0]!.variations[0]!;
}

const notesOf = (type: string) => db.select({ userId: notifications.userId }).from(notifications).where(eq(notifications.type, type));
const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000);

beforeEach(async () => {
  db = await freshDb();
  setAiFetch(createFakeAi().fetchImpl as never);
  ({ owner } = await bootstrapOrg());
  a = (await createCompany(owner, { name: "Complete Homecare Ohio", website: "https://ohio.example.com" })).id;
  await upsertProvider(owner, { providerKey: "openai", apiKey: "sk-test-openai-1234", isDefault: true, defaultModels: { text: "gpt-test-1", image: "gpt-image-test", analysis: "gpt-test-1" } });
  await testProvider(owner, "openai");
  cm = await addMember(db, owner, "cm@example.test", "creative_manager", [{ companyId: a }]);
  appr = await addMember(db, owner, "appr@example.test", "approver", [{ companyId: a, isApprover: true }]);
});
afterEach(() => {
  setAiFetch(undefined);
  setEmailSender(undefined);
});

describe("approval due dates", () => {
  it("reminds before the due date, escalates once when overdue, and emits approval.overdue", async () => {
    const v = await makeCreative();
    const wf = await createWorkflow(owner, { name: "Chase overdue reviews", companyId: a, trigger: { type: "event", event: "approval.overdue" }, actions: [{ type: "notify", params: { permissions: ["creatives.assign"], title: "Overdue review" } }] });
    const now = Date.now();
    await submitForApproval(cm, v.id, { approverIds: [appr.userId], dueAt: new Date(now + 2 * 3600_000).toISOString() });

    expect(await processApprovalDeadlines(new Date(now))).toMatchObject({ reminded: 1, escalated: 0 });
    expect((await notesOf("approvals.due_soon")).map((n) => n.userId)).toEqual([appr.userId]);
    expect(await processApprovalDeadlines(new Date(now))).toMatchObject({ reminded: 0 }); // no duplicate

    const later = new Date(now + 3 * 3600_000);
    expect(await processApprovalDeadlines(later)).toMatchObject({ escalated: 1, creatives: 1 });
    expect((await notesOf("approvals.overdue")).map((n) => n.userId)).toEqual([appr.userId]);
    const escalatedTo = (await notesOf("approvals.escalated")).map((n) => n.userId).sort();
    expect(escalatedTo).toEqual([cm.userId, owner.userId].sort()); // assigner + users who can assign; not the reviewer
    expect(await processApprovalDeadlines(later)).toMatchObject({ escalated: 0 });
    expect((await listRuns(owner, { workflowId: wf.id })).length).toBe(1);
    expect((await db.select().from(auditLogs).where(eq(auditLogs.action, "approval.overdue"))).length).toBe(1);

    // Re-assigning with a new due date resets the reminders for that date.
    await submitForApproval(cm, v.id, { approverIds: [appr.userId], dueAt: new Date(now + 26 * 3600_000).toISOString() });
    expect(await processApprovalDeadlines(new Date(now + 4 * 3600_000))).toMatchObject({ reminded: 1, escalated: 0 });
  });

  it("ignores reviews that were decided or have no due date, and shows overdue state", async () => {
    const v1 = await makeCreative();
    const v2 = await makeCreative();
    const past = new Date(Date.now() - 3600_000).toISOString();
    await submitForApproval(cm, v1.id, { approverIds: [appr.userId], dueAt: past });
    await submitForApproval(cm, v2.id, { approverIds: [appr.userId] });
    expect((await getApprovalState(appr, v1.id)).assignments[0]!.overdue).toBe(true);
    expect((await listApprovals(appr, {})).items.find((i) => i.id === v1.id)!.overdue).toBe(true);
    await decide(appr, v1.id, { decision: "approved", versionNo: 1 });
    expect(await processApprovalDeadlines()).toMatchObject({ reminded: 0, escalated: 0 });
  });
});

describe("media purge", () => {
  async function upload(name: string) {
    const buf = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#123456" } }).png().toBuffer();
    return storeMedia({ organizationId: owner.organizationId, companyId: a, buf, mimeType: "image/png", kind: "image", source: "uploaded", filename: name, width: 8, height: 8, uploadedBy: owner.userId });
  }

  it("permanently removes only old, unreferenced deleted files (row + stored object)", async () => {
    const old = await upload("old.png");
    const recent = await upload("recent.png");
    const live = await upload("live.png");
    await deleteMedia(owner, old.id);
    await deleteMedia(owner, recent.id);
    await db.update(mediaLibrary).set({ deletedAt: daysAgo(40) }).where(eq(mediaLibrary.id, old.id));
    await db.update(mediaLibrary).set({ deletedAt: daysAgo(5) }).where(eq(mediaLibrary.id, recent.id));
    const [oldRow] = await db.select().from(mediaLibrary).where(eq(mediaLibrary.id, old.id));
    expect(await storage().get(oldRow!.storageKey)).not.toBeNull();

    expect(await purgeDeletedMedia()).toEqual({ purged: 1, failed: 0 });
    const left = (await db.select({ id: mediaLibrary.id }).from(mediaLibrary).where(inArray(mediaLibrary.id, [old.id, recent.id, live.id]))).map((r) => r.id).sort();
    expect(left).toEqual([recent.id, live.id].sort());
    expect(await storage().get(oldRow!.storageKey)).toBeNull();
    expect((await db.select().from(auditLogs).where(eq(auditLogs.action, "media.purge")))[0]!.newValue).toMatchObject({ files: 1 });
  });

  it("keeps files still used by a creative version or by newer versions", async () => {
    const v = await makeCreative();
    const [asset] = await db.select().from(creativeAssets).where(eq(creativeAssets.variationId, v.id));
    // Even if such a file were soft-deleted (the API refuses while in use), creative history keeps it.
    await db.update(mediaLibrary).set({ deletedAt: daysAgo(90) }).where(eq(mediaLibrary.id, asset!.mediaId));
    const root = await upload("root.png");
    const child = await upload("child.png");
    await db.update(mediaLibrary).set({ rootId: root.id, versionNo: 2 }).where(eq(mediaLibrary.id, child.id));
    await db.update(mediaLibrary).set({ deletedAt: daysAgo(90) }).where(eq(mediaLibrary.id, root.id));
    expect(await purgeDeletedMedia()).toEqual({ purged: 0, failed: 0 });
    expect(await db.select().from(mediaLibrary).where(and(eq(mediaLibrary.id, asset!.mediaId)))).toHaveLength(1);
    expect(await db.select().from(mediaLibrary).where(eq(mediaLibrary.id, root.id))).toHaveLength(1);
  });
});
