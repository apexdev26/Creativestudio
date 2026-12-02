import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { addMember, bootstrapOrg, freshDb } from "./helpers";
import { createFakeAi } from "./fake-ai";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { setAiFetch } from "@/server/modules/ai/providers/types";
import { testProvider, upsertProvider } from "@/server/modules/ai/config";
import { getJob, runWorkerOnce } from "@/server/modules/ai/jobs";
import { createCompany } from "@/server/modules/companies/service";
import { createCreativeRequest, getCreativeRequest } from "@/server/modules/creatives/requests";
import { getCreative, updateCreative } from "@/server/modules/creatives/variations";
import {
  addComment,
  approvalHistory,
  approvalSummary,
  decide,
  deleteComment,
  getApprovalState,
  listApprovals,
  removeAssignment,
  setCommentResolved,
  submitForApproval,
  uploadReplacement,
} from "@/server/modules/approvals/service";
import { getOverview } from "@/server/modules/dashboard/service";
import { setNotificationPrefs } from "@/server/modules/notifications/service";
import { setEmailSender, type EmailMessage } from "@/server/modules/email/service";
import { inviteMember } from "@/server/modules/members/service";
import { getSystemRoleId } from "@/server/modules/rbac/sync";
import { aiGenerationJobs, creativeApprovals, notifications } from "@/server/db/schema";

let db: Db;
let owner: AuthContext;
let cm: AuthContext; // creative manager (creates + assigns)
let appr: AuthContext; // approver for company A
let adv: AuthContext; // advertiser for company A
let a: string;
let b: string;
let sent: (EmailMessage & { from: string })[];

async function drain() {
  for (let i = 0; i < 30; i++) {
    await db.update(aiGenerationJobs).set({ runAfter: new Date(Date.now() - 1000) }).where(eq(aiGenerationJobs.status, "queued"));
    if ((await runWorkerOnce("t", 50)) === 0) return;
  }
}

async function makeCreative(companyId = a, by = cm) {
  const { id } = await createCreativeRequest(by, { prompt: "Lead-generation creatives for caregivers", companyIds: [companyId], creativeType: "static_image", variations: 1, sizes: ["1080x1080"] });
  await drain();
  return (await getCreativeRequest(by, id)).companies[0]!.variations[0]!;
}

const notesFor = (userId: string, type: string) => db.select().from(notifications).where(and(eq(notifications.userId, userId), eq(notifications.type, type)));

beforeEach(async () => {
  db = await freshDb();
  setAiFetch(createFakeAi().fetchImpl as never);
  sent = [];
  ({ owner } = await bootstrapOrg());
  a = (await createCompany(owner, { name: "Complete Homecare Ohio", website: "https://ohio.example.com" })).id;
  b = (await createCompany(owner, { name: "Complete Homecare Texas" })).id;
  await upsertProvider(owner, { providerKey: "openai", apiKey: "sk-test-openai-1234", isDefault: true, defaultModels: { text: "gpt-test-1", image: "gpt-image-test", analysis: "gpt-test-1" } });
  await testProvider(owner, "openai");
  cm = await addMember(db, owner, "cm@example.test", "creative_manager", [{ companyId: a }, { companyId: b }]);
  appr = await addMember(db, owner, "appr@example.test", "approver", [{ companyId: a, isApprover: true }]);
  adv = await addMember(db, owner, "adv@example.test", "advertiser", [{ companyId: a }]);
});
afterEach(() => {
  setAiFetch(undefined);
  setEmailSender(undefined);
});

describe("approval workflow", () => {
  it("submits to eligible reviewers and approves the exact current version", async () => {
    const v = await makeCreative();
    await expect(submitForApproval(cm, v.id, { approverIds: [adv.userId] })).rejects.toMatchObject({ code: "bad_request" });
    const s = await submitForApproval(cm, v.id, { approverIds: [appr.userId], message: "Please review" });
    expect(s.approvalStatus).toBe("pending");
    expect(s.assignments).toMatchObject([{ assigneeId: appr.userId, status: "pending", message: "Please review" }]);
    expect(await notesFor(appr.userId, "approvals.assigned")).toHaveLength(1);

    // Only creatives.approve may approve; decisions must target the current version.
    await expect(decide(cm, v.id, { decision: "approved", versionNo: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await expect(decide(appr, v.id, { decision: "approved", versionNo: 2 })).rejects.toMatchObject({ code: "conflict" });
    const done = await decide(appr, v.id, { decision: "approved", versionNo: 1, feedback: "Looks good" });
    expect(done).toMatchObject({ approvalStatus: "approved", approvedVersionNo: 1 });
    expect(done.assignments[0]!.status).toBe("approved");
    await expect(decide(appr, v.id, { decision: "approved", versionNo: 1 })).rejects.toMatchObject({ code: "conflict" });

    expect(await notesFor(cm.userId, "approvals.approved")).toHaveLength(1);
    expect(await notesFor(adv.userId, "approvals.ready_for_publishing")).toHaveLength(1);
    expect(done.history.map((h) => h.event)).toEqual(["approved", "submitted"]);
    expect(done.history[0]).toMatchObject({ actorName: "appr", feedback: "Looks good", versionNo: 1 });
  });

  it("requires feedback to reject or request revisions; resubmission reopens reviewers", async () => {
    const v = await makeCreative();
    await submitForApproval(cm, v.id, { approverIds: [appr.userId] });
    await expect(decide(appr, v.id, { decision: "rejected", versionNo: 1 })).rejects.toMatchObject({ name: "ZodError" });
    await expect(decide(appr, v.id, { decision: "revision_requested", versionNo: 1, feedback: "" })).rejects.toMatchObject({ name: "ZodError" });
    const r = await decide(appr, v.id, { decision: "rejected", versionNo: 1, feedback: "Off-brand imagery" });
    expect(r.approvalStatus).toBe("rejected");
    expect(await notesFor(cm.userId, "approvals.rejected")).toHaveLength(1);
    // Editing a rejected creative doesn't auto-resubmit…
    expect((await updateCreative(cm, v.id, { headline: "New angle" })).approvalStatus).toBe("rejected");
    // …an explicit resubmit does, and the earlier reviewer is asked again.
    const again = await submitForApproval(cm, v.id, { approverIds: [appr.userId] });
    expect(again).toMatchObject({ approvalStatus: "pending", currentVersionNo: 2 });
    expect(again.assignments[0]!.status).toBe("pending");
  });

  it("revision upload moves the creative back to pending and notifies the reviewer", async () => {
    const v = await makeCreative();
    await submitForApproval(cm, v.id, { approverIds: [appr.userId] });
    await decide(appr, v.id, { decision: "revision_requested", versionNo: 1, feedback: "Shorter headline please" });
    expect((await notesFor(cm.userId, "approvals.revision_requested"))[0]!.body).toBe("Shorter headline please");
    const edited = await updateCreative(cm, v.id, { headline: "Care at home" });
    expect(edited).toMatchObject({ approvalStatus: "pending", currentVersionNo: 2 });
    const st = await getApprovalState(appr, v.id);
    expect(st.history[0]).toMatchObject({ event: "revision_uploaded", versionNo: 2 });
    expect(st.assignments[0]!.status).toBe("pending");
    expect(await notesFor(appr.userId, "approvals.revision_uploaded")).toHaveLength(1);
    expect((await listApprovals(appr, { tab: "mine" })).items.map((i) => i.id)).toEqual([v.id]);
  });

  it("requires re-approval when an approved creative is modified and keeps the approved version", async () => {
    const v = await makeCreative();
    await submitForApproval(cm, v.id, { approverIds: [appr.userId] });
    await decide(appr, v.id, { decision: "approved", versionNo: 1 });
    const edited = await updateCreative(cm, v.id, { primaryText: "Updated text" });
    expect(edited).toMatchObject({ approvalStatus: "pending", approvedVersionNo: 1, currentVersionNo: 2 });
    const st = await getApprovalState(appr, v.id);
    expect(st.history[0]!.event).toBe("reapproval_required");
    expect(await notesFor(appr.userId, "approvals.reapproval_required")).toHaveLength(1);
    // Approval history is append-only and complete.
    const rows = await db.select().from(creativeApprovals).where(eq(creativeApprovals.variationId, v.id));
    expect(rows.map((r) => r.event).sort()).toEqual(["approved", "reapproval_required", "submitted"]);
  });

  it("lets reviewers upload a replacement fitted to the slot size", async () => {
    const v = await makeCreative();
    await submitForApproval(cm, v.id, { approverIds: [appr.userId] });
    await decide(appr, v.id, { decision: "revision_requested", versionNo: 1, feedback: "Use our approved photo" });
    const photo = await sharp({ create: { width: 800, height: 500, channels: 3, background: "#00ff00" } }).png().toBuffer();
    const file = new File([new Uint8Array(photo)], "approved-photo.png", { type: "image/png" });
    await expect(uploadReplacement(adv, v.id, { sizeKey: "1080x1080" }, file)).rejects.toMatchObject({ code: "forbidden" });
    const st = await uploadReplacement(appr, v.id, { sizeKey: "1080x1080" }, file);
    expect(st).toMatchObject({ approvalStatus: "pending", currentVersionNo: 2 });
    const c = await getCreative(cm, v.id);
    expect(c.assets[0]!.mediaId).not.toBe(v.assets[0]!.mediaId);
    expect(c.versions[0]!.changeNote).toMatch(/Replacement uploaded/);
    await expect(uploadReplacement(appr, v.id, { sizeKey: "1200x628" }, file)).rejects.toMatchObject({ code: "not_found" });
  });

  it("removes an assignment and records it", async () => {
    const v = await makeCreative();
    await submitForApproval(cm, v.id, { approverIds: [appr.userId, owner.userId] });
    const st = await removeAssignment(cm, v.id, owner.userId);
    expect(st.assignments.map((x) => x.assigneeId)).toEqual([appr.userId]);
    expect(st.history[0]!.event).toBe("assignment_removed");
  });
});

describe("comments and annotations", () => {
  it("validates annotations, enforces permissions and supports resolve/delete", async () => {
    const v = await makeCreative();
    const mediaId = v.assets[0]!.mediaId;
    const c = await addComment(appr, v.id, { body: "Logo too small here", annotation: { mediaId, x: 0.6, y: 0.7, w: 0.3, h: 0.2 } });
    expect(c).toMatchObject({ versionNo: 1, authorName: "appr", annotation: { mediaId } });
    await expect(addComment(appr, v.id, { body: "x", annotation: { mediaId: v.id, x: 0, y: 0, w: 0.1, h: 0.1 } })).rejects.toMatchObject({ code: "bad_request" });
    await expect(addComment(appr, v.id, { body: "x", annotation: { mediaId, x: 0.9, y: 0, w: 0.5, h: 0.1 } })).rejects.toMatchObject({ name: "ZodError" });
    const viewer = await addMember(db, owner, "viewer@example.test", "viewer", [{ companyId: a }]);
    await expect(addComment(viewer, v.id, { body: "hi" })).rejects.toMatchObject({ code: "forbidden" });
    expect(await notesFor(cm.userId, "approvals.comment")).toHaveLength(1);
    const reply = await addComment(cm, v.id, { body: "Fixed in v2", parentId: c.id });
    expect(reply.parentId).toBe(c.id);
    expect((await setCommentResolved(cm, v.id, c.id, true)).resolvedBy).toBe(cm.userId);
    await expect(deleteComment(cm, v.id, c.id)).rejects.toMatchObject({ code: "forbidden" });
    await deleteComment(appr, v.id, c.id);
    expect((await getApprovalState(cm, v.id)).comments.map((x) => x.id)).toEqual([reply.id]);
  });
});

describe("approval center scope", () => {
  it("shows each user only their companies, with per-company counts and history", async () => {
    const va = await makeCreative(a);
    const vb = await makeCreative(b);
    await submitForApproval(cm, va.id, { approverIds: [appr.userId] });
    await submitForApproval(cm, vb.id, { approverIds: [owner.userId] });
    const sum = await approvalSummary(appr);
    expect(sum.mine).toBe(1);
    expect(sum.companies.map((c) => [c.companyName, c.pending])).toEqual([["Complete Homecare Ohio", 1]]);
    expect((await listApprovals(appr, { tab: "pending" })).items.map((i) => i.id)).toEqual([va.id]);
    expect((await listApprovals(owner, { tab: "pending" })).total).toBe(2);
    await expect(getApprovalState(appr, vb.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(decide(appr, vb.id, { decision: "approved", versionNo: 1 })).rejects.toMatchObject({ code: "not_found" });
    expect((await approvalHistory(appr)).every((h) => h.h.companyId === a)).toBe(true);
    const ov = await getOverview(owner);
    expect(ov.metrics.pendingApprovals).toEqual({ value: 2, available: true });
    expect(ov.metrics.generatedCreatives).toEqual({ value: 2, available: true });
  });
});

describe("email notifications", () => {
  it("queues encrypted emails, respects opt-out, wipes payloads and hides email jobs", async () => {
    setEmailSender(async (m) => {
      sent.push(m);
    });
    const v = await makeCreative();
    await setNotificationPrefs(adv, { emailNotifications: false });
    await submitForApproval(cm, v.id, { approverIds: [appr.userId] });
    const [job] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.jobType, "email.send"));
    expect(JSON.stringify(job!.input)).not.toContain("appr@example.test"); // encrypted at rest
    await expect(getJob(owner, job!.id)).rejects.toMatchObject({ code: "not_found" });
    await drain();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "appr@example.test" });
    expect(sent[0]!.text).toContain(`http://localhost:3000/approvals/${v.id}`);
    expect(sent[0]!.html).not.toContain("<script");
    const [after] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.id, job!.id));
    expect(after!.input).toEqual({ wiped: true });

    await decide(appr, v.id, { decision: "approved", versionNo: 1 });
    await drain();
    // Creator gets "approved"; the owner (can create campaigns) gets "ready for publishing";
    // the advertiser opted out of email (still gets the in-app notification).
    expect(sent.map((m) => m.to).sort()).toEqual(["appr@example.test", "cm@example.test", "owner@example.test"]);
    expect(await notesFor(adv.userId, "approvals.ready_for_publishing")).toHaveLength(1);
  });

  it("emails invitation links when a driver is configured", async () => {
    setEmailSender(async (m) => {
      sent.push(m);
    });
    const roleId = await getSystemRoleId(db, owner.organizationId, "viewer");
    const res = await inviteMember(owner, { email: "new@example.test", name: "New Person", roleIds: [roleId], companies: [] });
    expect(res.emailQueued).toBe(true);
    await drain();
    expect(sent[0]).toMatchObject({ to: "new@example.test" });
    expect(sent[0]!.text).toContain(res.inviteUrl);
  });

  it("sends nothing when email is not configured", async () => {
    const v = await makeCreative();
    await submitForApproval(cm, v.id, { approverIds: [appr.userId] });
    expect(await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.jobType, "email.send"))).toHaveLength(0);
  });
});
