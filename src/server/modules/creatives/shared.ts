import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import type { PermissionKey } from "@/server/modules/rbac/permissions";
import { notFound } from "@/server/http/errors";
import { getAccess } from "@/server/modules/rbac/access";
import {
  approvalAssignments,
  creativeApprovals,
  companyMembers,
  creativeAssets,
  creativeRequestCompanies,
  creativeRequests,
  creativeVariations,
  creativeVersions,
  users,
  type CreativeContent,
  type GenerationStatus,
} from "@/server/db/schema";
import { can, loadAccessProfile } from "@/server/modules/rbac/access";
import { notify } from "@/server/modules/notifications/service";

export type Variation = typeof creativeVariations.$inferSelect;
export type RequestRow = typeof creativeRequests.$inferSelect;
export type RequestStatus = "queued" | "processing" | "completed" | "partial" | "failed" | "cancelled";

export interface AssetInput {
  mediaId: string;
  role: string;
  sizeKey: string;
  width: number;
  height: number;
}

export function contentOf(v: Pick<Variation, "title" | "headline" | "primaryText" | "description" | "cta" | "destinationUrl" | "notes" | "imagePrompt" | "cards">): CreativeContent {
  return {
    title: v.title,
    headline: v.headline,
    primaryText: v.primaryText,
    description: v.description,
    cta: v.cta,
    destinationUrl: v.destinationUrl,
    notes: v.notes,
    imagePrompt: v.imagePrompt,
    cards: v.cards ?? null,
  };
}

/**
 * Append a version (content snapshot + its assets) and make it current. Versions are immutable,
 * so history (and later approvals, Phase 5) always point at exactly what was reviewed.
 */
export async function createVersion(
  db: DbOrTx,
  v: Variation,
  opts: { content: CreativeContent; assets: AssetInput[]; changeNote: string; createdBy: string | null; extra?: Partial<Variation> },
) {
  const versionNo = v.currentVersionNo + 1;
  const [ver] = await db
    .insert(creativeVersions)
    .values({ organizationId: v.organizationId, variationId: v.id, versionNo, content: opts.content, changeNote: opts.changeNote, createdBy: opts.createdBy })
    .returning();
  if (opts.assets.length) {
    await db.insert(creativeAssets).values(opts.assets.map((a) => ({ organizationId: v.organizationId, variationId: v.id, versionId: ver!.id, ...a })));
  }
  const c = opts.content;
  const [updated] = await db
    .update(creativeVariations)
    .set({
      currentVersionNo: versionNo,
      title: c.title,
      headline: c.headline,
      primaryText: c.primaryText,
      description: c.description,
      cta: c.cta,
      destinationUrl: c.destinationUrl,
      notes: c.notes,
      imagePrompt: c.imagePrompt,
      cards: c.cards,
      ...(opts.extra ?? {}),
    })
    .where(eq(creativeVariations.id, v.id))
    .returning();
  return { version: ver!, variation: updated! };
}

export async function versionAssets(db: DbOrTx, variationId: string, versionNo: number) {
  if (versionNo < 1) return [];
  return db
    .select({ id: creativeAssets.id, mediaId: creativeAssets.mediaId, role: creativeAssets.role, sizeKey: creativeAssets.sizeKey, width: creativeAssets.width, height: creativeAssets.height })
    .from(creativeAssets)
    .innerJoin(creativeVersions, eq(creativeVersions.id, creativeAssets.versionId))
    .where(and(eq(creativeAssets.variationId, variationId), eq(creativeVersions.versionNo, versionNo)))
    .orderBy(asc(creativeAssets.role), asc(creativeAssets.sizeKey));
}

/** Load a non-deleted creative the caller can view (404 otherwise, including other tenants). */
export async function loadVariation(ctx: AuthContext, id: string) {
  const db = await getDb();
  const [v] = await db.select().from(creativeVariations).where(and(eq(creativeVariations.id, id), eq(creativeVariations.organizationId, ctx.organizationId), isNull(creativeVariations.deletedAt)));
  const access = await getAccess(ctx);
  if (!v || !(access.accessAll || access.memberCompanyIds.has(v.companyId)) || !can(access, "creatives.view", v.companyId)) throw notFound("Creative");
  return v;
}

/**
 * Approval status after a content change (new version):
 * approved → pending (modified after approval needs approval again); revision_requested → pending (revision uploaded).
 */
export function statusAfterChange(v: Pick<Variation, "approvalStatus">): Partial<Variation> {
  return v.approvalStatus === "approved" || v.approvalStatus === "revision_requested" ? { approvalStatus: "pending" } : {};
}

/** Record the history event, reopen review assignments and notify reviewers after a new version. */
export async function afterContentChange(before: Variation["approvalStatus"], after: Variation, actor: { id: string; name: string } | null) {
  if (before !== "approved" && before !== "revision_requested") return;
  const db = await getDb();
  const event = before === "approved" ? "reapproval_required" : "revision_uploaded";
  await db.insert(creativeApprovals).values({ organizationId: after.organizationId, companyId: after.companyId, variationId: after.id, versionNo: after.currentVersionNo, event, actorId: actor?.id ?? null, actorName: actor?.name ?? "System" });
  let assignees = await db
    .update(approvalAssignments)
    .set({ status: "pending", decidedAt: null, assignedAt: new Date() })
    .where(eq(approvalAssignments.variationId, after.id))
    .returning({ assigneeId: approvalAssignments.assigneeId });
  if (!assignees.length && after.approvedBy) {
    // Approved without an assignment (any authorised approver may decide): ask the last approver again.
    const eligible = await usersWithPermission(after.organizationId, after.companyId, "creatives.approve");
    if (eligible.some((u) => u.id === after.approvedBy)) {
      await db.insert(approvalAssignments).values({ organizationId: after.organizationId, companyId: after.companyId, variationId: after.id, assigneeId: after.approvedBy, assignedBy: actor?.id ?? null });
      assignees = [{ assigneeId: after.approvedBy }];
    }
  }
  const title = event === "reapproval_required" ? `Approved creative "${after.title}" was changed (v${after.currentVersionNo}) and needs approval again` : `Revision uploaded for "${after.title}" (v${after.currentVersionNo})`;
  await notify(
    assignees
      .filter((a) => a.assigneeId !== actor?.id)
      .map((a) => ({ organizationId: after.organizationId, userId: a.assigneeId, companyId: after.companyId, type: event === "reapproval_required" ? "approvals.reapproval_required" : "approvals.revision_uploaded", title, link: `/approvals/${after.id}`, email: true })),
  );
}

/** Active users who can access the company and hold `permission` there. */
export async function usersWithPermission(organizationId: string, companyId: string, permission: PermissionKey) {
  const db = await getDb();
  const rows = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(eq(users.organizationId, organizationId), eq(users.status, "active"), isNull(users.deletedAt)))
    .orderBy(asc(users.name));
  const out: typeof rows = [];
  for (const r of rows) if (can(await loadAccessProfile(db, r.id), permission, companyId)) out.push(r);
  return out;
}

/** Active users who can access the company and hold `creatives.approve` there; flagged approvers first. */
export async function eligibleApprovers(organizationId: string, companyId: string) {
  const db = await getDb();
  const rows = await db
    .select({ id: users.id, name: users.name, email: users.email, isApprover: companyMembers.isApprover })
    .from(users)
    .leftJoin(companyMembers, and(eq(companyMembers.userId, users.id), eq(companyMembers.companyId, companyId)))
    .where(and(eq(users.organizationId, organizationId), eq(users.status, "active"), isNull(users.deletedAt)))
    .orderBy(asc(users.name));
  const out: { id: string; name: string; email: string; isApprover: boolean }[] = [];
  for (const r of rows) {
    const p = await loadAccessProfile(db, r.id);
    if (can(p, "creatives.approve", companyId)) out.push({ id: r.id, name: r.name, email: r.email, isApprover: r.isApprover ?? false });
  }
  return out.sort((a, b) => Number(b.isApprover) - Number(a.isApprover));
}

export function deriveRequestStatus(state: RequestRow["state"], companyStatuses: GenerationStatus[], variationStatuses: GenerationStatus[]): RequestStatus {
  if (state === "cancelled") return "cancelled";
  const all = [...companyStatuses, ...variationStatuses];
  if (all.some((s) => s === "processing")) return "processing";
  if (all.some((s) => s === "queued" || s === "pending")) return all.some((s) => s === "completed") ? "processing" : "queued";
  const failed = companyStatuses.filter((s) => s === "failed").length + variationStatuses.filter((s) => s === "failed").length;
  if (!failed) return "completed";
  const done = variationStatuses.filter((s) => s === "completed").length;
  return done ? "partial" : "failed";
}

export async function requestStatus(db: DbOrTx, request: RequestRow, companyIds?: string[]) {
  const cConds = [eq(creativeRequestCompanies.requestId, request.id)];
  const vConds = [eq(creativeVariations.requestId, request.id), isNull(creativeVariations.deletedAt)];
  if (companyIds) {
    cConds.push(inArray(creativeRequestCompanies.companyId, companyIds));
    vConds.push(inArray(creativeVariations.companyId, companyIds));
  }
  const [cs, vs] = await Promise.all([
    db.select({ s: creativeRequestCompanies.status }).from(creativeRequestCompanies).where(and(...cConds)),
    db.select({ s: creativeVariations.generationStatus }).from(creativeVariations).where(and(...vConds)),
  ]);
  const counts = { companies: cs.length, variations: vs.length, completed: vs.filter((v) => v.s === "completed").length, failed: vs.filter((v) => v.s === "failed").length + cs.filter((c) => c.s === "failed").length };
  return { status: deriveRequestStatus(request.state, cs.map((c) => c.s), vs.map((v) => v.s)), counts };
}

/** Notify the creator once when a request has nothing left to do. */
export async function maybeFinishRequest(requestId: string | null) {
  if (!requestId) return;
  const db = await getDb();
  const [req] = await db.select().from(creativeRequests).where(eq(creativeRequests.id, requestId));
  if (!req || req.notifiedAt) return;
  const { status, counts } = await requestStatus(db, req);
  if (status === "queued" || status === "processing") return;
  const [claimed] = await db
    .update(creativeRequests)
    .set({ notifiedAt: new Date() })
    .where(and(eq(creativeRequests.id, requestId), isNull(creativeRequests.notifiedAt)))
    .returning({ id: creativeRequests.id });
  if (!claimed || !req.createdBy) return;
  const title =
    status === "completed"
      ? `Creative request "${req.title}" is ready (${counts.completed} creatives)`
      : status === "cancelled"
        ? `Creative request "${req.title}" was cancelled`
        : `Creative request "${req.title}" finished with ${counts.failed} failure${counts.failed === 1 ? "" : "s"}`;
  await notify({ organizationId: req.organizationId, userId: req.createdBy, type: "creatives.request_finished", title, link: `/creative-studio/requests/${req.id}` });
}
