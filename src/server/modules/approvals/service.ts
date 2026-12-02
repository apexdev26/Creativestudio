import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import {
  APPROVAL_EVENTS,
  approvalAssignments,
  approvalComments,
  companies,
  creativeApprovals,
  creativeVariations,
  users,
  type ApprovalEvent,
} from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere, authorizeCompany, can, companiesWithPermission, getAccess } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { notify, type NewNotification } from "@/server/modules/notifications/service";
import { badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import { readMediaUpload, storeMedia } from "@/server/modules/media/service";
import { renderToSize } from "@/server/modules/creatives/imaging";
import { emitAutomationEvent } from "@/server/modules/automation/events";
import {
  afterContentChange,
  contentOf,
  createVersion,
  eligibleApprovers,
  loadVariation,
  statusAfterChange,
  usersWithPermission,
  versionAssets,
  type Variation,
} from "@/server/modules/creatives/shared";

/**
 * Creative approval workflow (requirements §11):
 *   draft ──submit──▶ pending ──approve──▶ approved ──(any edit)──▶ pending (re-approval)
 *                        │ ├─reject (feedback required)──▶ rejected ──resubmit──▶ pending
 *                        │ └─request revision (comment required)──▶ revision_requested ──(new version)──▶ pending
 * Any user holding `creatives.approve` (approve) / `creatives.reject` (reject, revision) in the company may decide;
 * assigned reviewers are who gets asked and notified. Decisions must target the current version (optimistic check).
 * Every step is written to the append-only `creative_approvals` history and the audit log.
 */

const link = (id: string) => `/approvals/${id}`;

async function logEvent(v: Variation, event: ApprovalEvent, ctx: AuthContext | null, feedback?: string | null, details: Record<string, unknown> = {}) {
  const db = await getDb();
  await db.insert(creativeApprovals).values({
    organizationId: v.organizationId,
    companyId: v.companyId,
    variationId: v.id,
    versionNo: v.currentVersionNo,
    event,
    actorId: ctx?.userId ?? null,
    actorName: ctx?.name ?? "System",
    feedback: feedback ?? null,
    details,
  });
}

// ── Submission & assignment ──────────────────────────────────────────────────

export const submitSchema = z
  .object({
    approverIds: z.array(z.uuid()).min(1, "Choose at least one approver").max(10).optional(),
    /** Back-compat with the Phase 4 single-approver API. */
    approverId: z.uuid().optional(),
    message: z.string().trim().max(500).optional(),
    dueAt: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((d) => d.approverIds?.length || d.approverId, { message: "Choose at least one approver", path: ["approverIds"] });

async function assignAndSubmit(ctx: AuthContext | null, v: Variation, approverIds: string[], opts: { message?: string; dueAt?: Date | null; assignedBy: string | null; actorName: string }) {
  const db = await getDb();
  const resubmission = v.approvalStatus === "rejected" || v.approvalStatus === "revision_requested";
  await db.transaction(async (tx) => {
    for (const assigneeId of approverIds) {
      await tx
        .insert(approvalAssignments)
        .values({ organizationId: v.organizationId, companyId: v.companyId, variationId: v.id, assigneeId, assignedBy: opts.assignedBy, message: opts.message ?? null, dueAt: opts.dueAt ?? null })
        .onConflictDoUpdate({
          target: [approvalAssignments.variationId, approvalAssignments.assigneeId],
          set: { status: "pending", decidedAt: null, assignedAt: new Date(), assignedBy: opts.assignedBy, message: opts.message ?? null, dueAt: opts.dueAt ?? null, remindedAt: null, escalatedAt: null },
        });
    }
    if (resubmission) {
      // Earlier reviewers of a rejected/revised creative are asked again.
      await tx.update(approvalAssignments).set({ status: "pending", decidedAt: null, assignedAt: new Date(), remindedAt: null, escalatedAt: null }).where(and(eq(approvalAssignments.variationId, v.id), ne(approvalAssignments.status, "pending")));
    }
    await tx
      .update(creativeVariations)
      .set({ approvalStatus: "pending", assignedApproverId: approverIds[0] ?? v.assignedApproverId, submittedAt: new Date(), submittedBy: opts.assignedBy })
      .where(eq(creativeVariations.id, v.id));
  });
  await logEvent(v, "submitted", ctx, opts.message ?? null, { approverIds, resubmission });
  await emitAutomationEvent(v.organizationId, "creative.submitted", { companyId: v.companyId, creativeId: v.id, actorId: opts.assignedBy });
  const all = await db.select({ assigneeId: approvalAssignments.assigneeId }).from(approvalAssignments).where(and(eq(approvalAssignments.variationId, v.id), eq(approvalAssignments.status, "pending")));
  await notify(
    all
      .filter((a) => a.assigneeId !== opts.assignedBy)
      .map(
        (a): NewNotification => ({
          organizationId: v.organizationId,
          userId: a.assigneeId,
          companyId: v.companyId,
          type: "approvals.assigned",
          title: `${opts.actorName} asked you to review "${v.title}"${resubmission ? " (resubmitted)" : ""}`,
          body: opts.message ?? null,
          link: link(v.id),
          email: true,
        }),
      ),
  );
}

export async function submitForApproval(ctx: AuthContext, id: string, raw: unknown) {
  const data = submitSchema.parse(raw);
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, "creatives.assign", v.companyId);
  if (v.generationStatus !== "completed") throw conflict("Only fully generated creatives can be submitted for approval.");
  if (v.approvalStatus === "approved") throw conflict("This creative is already approved. Edit it to start a new approval round.");
  const ids = [...new Set(data.approverIds ?? [data.approverId!])];
  const eligible = new Set((await eligibleApprovers(ctx.organizationId, v.companyId)).map((a) => a.id));
  const bad = ids.filter((x) => !eligible.has(x));
  if (bad.length) throw badRequest("One or more selected people can't approve creatives for this company (they need access to it and the 'Approve creatives' permission).");
  await assignAndSubmit(ctx, v, ids, { message: data.message, dueAt: data.dueAt ? new Date(data.dueAt) : null, assignedBy: ctx.userId, actorName: ctx.name });
  await recordAudit(ctx, {
    action: "creative.submit",
    entityType: "creative",
    entityId: id,
    companyId: v.companyId,
    previousValue: { approvalStatus: v.approvalStatus },
    newValue: { approvalStatus: "pending", approverIds: ids, versionNo: v.currentVersionNo },
  });
  return getApprovalState(ctx, id);
}

/** Bulk: submit every completed draft/rejected/revision creative of a request's company. */
export async function submitCompanyBatch(ctx: AuthContext, raw: unknown) {
  const data = z.object({ requestId: z.uuid(), companyId: z.uuid(), approverId: z.uuid().optional(), approverIds: z.array(z.uuid()).max(10).optional(), message: z.string().max(500).optional() }).parse(raw);
  await authorizeCompany(ctx, "creatives.assign", data.companyId);
  const db = await getDb();
  const rows = await db
    .select({ id: creativeVariations.id })
    .from(creativeVariations)
    .where(
      and(
        eq(creativeVariations.organizationId, ctx.organizationId),
        eq(creativeVariations.requestId, data.requestId),
        eq(creativeVariations.companyId, data.companyId),
        eq(creativeVariations.generationStatus, "completed"),
        inArray(creativeVariations.approvalStatus, ["draft", "revision_requested", "rejected"]),
        isNull(creativeVariations.deletedAt),
      ),
    );
  if (!rows.length) throw conflict("No completed draft creatives to submit for this company.");
  for (const r of rows) await submitForApproval(ctx, r.id, { approverIds: data.approverIds, approverId: data.approverId, message: data.message });
  return { submitted: rows.length };
}

/** Auto-submit after generation (request option): assign the company's flagged approver, else the first eligible. */
export async function autoSubmit(ctx: AuthContext, v: Variation) {
  if (v.approvalStatus !== "draft") return;
  const approver = (await eligibleApprovers(v.organizationId, v.companyId))[0];
  if (!approver) return;
  await assignAndSubmit(ctx, v, [approver.id], { assignedBy: ctx.userId, actorName: ctx.name });
  await recordAudit(ctx, { action: "creative.submit", entityType: "creative", entityId: v.id, companyId: v.companyId, newValue: { approverIds: [approver.id], auto: true } });
}

export async function removeAssignment(ctx: AuthContext, id: string, assigneeId: string) {
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, "creatives.assign", v.companyId);
  const db = await getDb();
  const [row] = await db.delete(approvalAssignments).where(and(eq(approvalAssignments.variationId, id), eq(approvalAssignments.assigneeId, assigneeId))).returning();
  if (!row) throw notFound("Assignment");
  await logEvent(v, "assignment_removed", ctx, null, { assigneeId });
  await recordAudit(ctx, { action: "creative.unassign", entityType: "creative", entityId: id, companyId: v.companyId, previousValue: { assigneeId } });
  return getApprovalState(ctx, id);
}

// ── Decisions ────────────────────────────────────────────────────────────────

export const decisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected", "revision_requested"]),
    /** The version the reviewer looked at — must still be current. */
    versionNo: z.coerce.number().int().min(1),
    feedback: z.string().trim().max(4000).optional(),
  })
  .superRefine((d, c) => {
    if (d.decision === "rejected" && (d.feedback ?? "").length < 3) c.addIssue({ code: "custom", path: ["feedback"], message: "Explain why the creative is rejected" });
    if (d.decision === "revision_requested" && (d.feedback ?? "").length < 3) c.addIssue({ code: "custom", path: ["feedback"], message: "Describe the revision you need" });
  });

const DECISION_TEXT = { approved: "approved", rejected: "rejected", revision_requested: "requested a revision of" } as const;

export async function decide(ctx: AuthContext, id: string, raw: unknown) {
  const data = decisionSchema.parse(raw);
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, data.decision === "approved" ? "creatives.approve" : "creatives.reject", v.companyId);
  if (v.generationStatus !== "completed") throw conflict("This creative is still being generated.");
  if (v.approvalStatus !== "pending") throw conflict(`This creative isn't awaiting approval (status: ${v.approvalStatus.replace("_", " ")}).`);
  if (data.versionNo !== v.currentVersionNo) throw conflict(`The creative changed while you were reviewing (now version ${v.currentVersionNo}). Reload and review the latest version.`);
  const db = await getDb();
  const now = new Date();
  await db.transaction(async (tx) => {
    // Status guard in the WHERE clause: two reviewers deciding at once can't both win.
    const [row] = await tx
      .update(creativeVariations)
      .set({
        approvalStatus: data.decision,
        ...(data.decision === "approved" ? { approvedVersionNo: v.currentVersionNo, approvedAt: now, approvedBy: ctx.userId } : {}),
      })
      .where(and(eq(creativeVariations.id, id), eq(creativeVariations.approvalStatus, "pending"), eq(creativeVariations.currentVersionNo, data.versionNo)))
      .returning({ id: creativeVariations.id });
    if (!row) throw conflict("Someone else decided on this creative a moment ago. Reload to see the latest status.");
    await tx
      .update(approvalAssignments)
      .set({ status: data.decision, decidedAt: now })
      .where(and(eq(approvalAssignments.variationId, id), eq(approvalAssignments.assigneeId, ctx.userId)));
    await tx
      .update(approvalAssignments)
      .set({ status: "closed", decidedAt: now })
      .where(and(eq(approvalAssignments.variationId, id), eq(approvalAssignments.status, "pending")));
  });
  await logEvent(v, data.decision, ctx, data.feedback ?? null);
  await emitAutomationEvent(v.organizationId, `creative.${data.decision}`, { companyId: v.companyId, creativeId: v.id, actorId: ctx.userId });
  await recordAudit(ctx, {
    action: `creative.${data.decision === "approved" ? "approve" : data.decision === "rejected" ? "reject" : "request_revision"}`,
    entityType: "creative",
    entityId: id,
    companyId: v.companyId,
    previousValue: { approvalStatus: "pending" },
    newValue: { approvalStatus: data.decision, versionNo: v.currentVersionNo, feedback: data.feedback ?? null },
  });

  // Notify: creator + submitter (+ advertisers when approved = ready for publishing).
  const recipients = new Set([v.createdBy, v.submittedBy].filter((x): x is string => Boolean(x) && x !== ctx.userId));
  const notes: NewNotification[] = [...recipients].map((userId) => ({
    organizationId: v.organizationId,
    userId,
    companyId: v.companyId,
    type: `approvals.${data.decision}`,
    title: `${ctx.name} ${DECISION_TEXT[data.decision]} "${v.title}"`,
    body: data.feedback ?? null,
    link: link(v.id),
    email: true,
  }));
  if (data.decision === "approved") {
    const advertisers = (await usersWithPermission(v.organizationId, v.companyId, "campaigns.create")).filter((u) => u.id !== ctx.userId).slice(0, 25);
    for (const a of advertisers) {
      notes.push({ organizationId: v.organizationId, userId: a.id, companyId: v.companyId, type: "approvals.ready_for_publishing", title: `"${v.title}" is approved and ready for publishing`, link: link(v.id), email: true });
    }
  }
  await notify(notes);
  return getApprovalState(ctx, id);
}

// ── Replacement upload (reviewer or creator) ─────────────────────────────────

export const replaceSchema = z.object({ role: z.string().regex(/^(primary|card_([1-9]|10))$/).default("primary"), sizeKey: z.string().regex(/^\d{3,4}x\d{3,4}$/), fit: z.coerce.boolean().default(true), note: z.string().trim().max(300).optional() });

async function requireReviewerOrEditor(ctx: AuthContext, companyId: string) {
  const access = await getAccess(ctx);
  if (!(["creatives.generate", "creatives.approve", "creatives.reject"] as const).some((p) => can(access, p, companyId))) throw forbidden();
}

/** Upload a replacement image for one slot → stored in the media library and saved as a new version. */
export async function uploadReplacement(ctx: AuthContext, id: string, rawMeta: unknown, file: File | null) {
  const meta = replaceSchema.parse(rawMeta);
  const v = await loadVariation(ctx, id);
  await requireReviewerOrEditor(ctx, v.companyId);
  if (["pending", "queued", "processing"].includes(v.generationStatus)) throw conflict("This creative is still being generated.");
  const db = await getDb();
  const current = await versionAssets(db, v.id, v.currentVersionNo);
  const slot = current.find((a) => a.role === meta.role && a.sizeKey === meta.sizeKey);
  if (!slot) throw notFound("Image slot");
  const up = await readMediaUpload(file);
  if (up.kind !== "image") throw badRequest("Replacements must be images.");
  const buf = meta.fit ? await renderToSize(up.buf, slot.width, slot.height, null) : up.buf;
  const width = meta.fit ? slot.width : (up.width ?? slot.width);
  const height = meta.fit ? slot.height : (up.height ?? slot.height);
  const before = v.approvalStatus;
  const { variation } = await db.transaction(async (tx) => {
    const m = await storeMedia(
      {
        organizationId: v.organizationId,
        companyId: v.companyId,
        buf,
        mimeType: meta.fit ? "image/jpeg" : up.mimeType,
        kind: "image",
        source: "uploaded",
        filename: (file?.name ?? "replacement").replace(/[\\/\x00-\x1f]/g, "").slice(0, 150) || "replacement.jpg",
        width,
        height,
        tags: ["replacement", meta.sizeKey],
        title: v.title,
        uploadedBy: ctx.userId,
      },
      tx,
    );
    const next = current.map((a) => (a.role === meta.role && a.sizeKey === meta.sizeKey ? { ...a, mediaId: m.id, width, height } : a));
    return createVersion(tx, v, {
      content: contentOf(v),
      assets: next.map((a) => ({ mediaId: a.mediaId, role: a.role, sizeKey: a.sizeKey, width: a.width, height: a.height })),
      changeNote: meta.note || `Replacement uploaded for ${meta.sizeKey} (${meta.role})`,
      createdBy: ctx.userId,
      extra: statusAfterChange(v),
    });
  });
  await afterContentChange(before, variation, { id: ctx.userId, name: ctx.name });
  await recordAudit(ctx, { action: "creative.replace_asset", entityType: "creative", entityId: id, companyId: v.companyId, newValue: { role: meta.role, sizeKey: meta.sizeKey, versionNo: variation.currentVersionNo } });
  return getApprovalState(ctx, id);
}

// ── Comments & annotations ───────────────────────────────────────────────────

export const commentSchema = z.object({
  body: z.string().trim().min(1, "Write a comment").max(4000),
  versionNo: z.coerce.number().int().min(1).optional(),
  parentId: z.uuid().optional(),
  annotation: z
    .object({ mediaId: z.uuid(), x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.005).max(1), h: z.number().min(0.005).max(1) })
    .refine((a) => a.x + a.w <= 1.0001 && a.y + a.h <= 1.0001, "Annotation must stay inside the image")
    .optional(),
});

async function requireCommenter(ctx: AuthContext, companyId: string) {
  const access = await getAccess(ctx);
  if (!(["creatives.generate", "creatives.approve", "creatives.reject", "creatives.assign"] as const).some((p) => can(access, p, companyId))) throw forbidden();
}

export async function addComment(ctx: AuthContext, id: string, raw: unknown) {
  const data = commentSchema.parse(raw);
  const v = await loadVariation(ctx, id);
  await requireCommenter(ctx, v.companyId);
  const versionNo = data.versionNo ?? v.currentVersionNo;
  if (versionNo > v.currentVersionNo) throw badRequest("Unknown version.");
  const db = await getDb();
  if (data.annotation) {
    const assets = await versionAssets(db, v.id, versionNo);
    if (!assets.some((a) => a.mediaId === data.annotation!.mediaId)) throw badRequest("Annotations must point at an image of that version.");
  }
  if (data.parentId) {
    const [p] = await db.select({ id: approvalComments.id }).from(approvalComments).where(and(eq(approvalComments.id, data.parentId), eq(approvalComments.variationId, id)));
    if (!p) throw notFound("Comment");
  }
  const [row] = await db
    .insert(approvalComments)
    .values({ organizationId: v.organizationId, companyId: v.companyId, variationId: id, versionNo, authorId: ctx.userId, authorName: ctx.name, body: data.body, annotation: data.annotation ?? null, parentId: data.parentId ?? null })
    .returning();
  await recordAudit(ctx, { action: "creative.comment", entityType: "creative", entityId: id, companyId: v.companyId, newValue: { commentId: row!.id, versionNo, annotated: Boolean(data.annotation) } });
  // In-app only (comments can be chatty): creator, submitter and assigned reviewers.
  const assignees = await db.select({ id: approvalAssignments.assigneeId }).from(approvalAssignments).where(eq(approvalAssignments.variationId, id));
  const to = new Set([v.createdBy, v.submittedBy, ...assignees.map((a) => a.id)].filter((x): x is string => Boolean(x) && x !== ctx.userId));
  await notify([...to].map((userId) => ({ organizationId: v.organizationId, userId, companyId: v.companyId, type: "approvals.comment", title: `${ctx.name} commented on "${v.title}"`, body: data.body.slice(0, 280), link: link(id) })));
  return row!;
}

export async function setCommentResolved(ctx: AuthContext, id: string, commentId: string, resolved: boolean) {
  const v = await loadVariation(ctx, id);
  await requireCommenter(ctx, v.companyId);
  const db = await getDb();
  const [row] = await db
    .update(approvalComments)
    .set(resolved ? { resolvedAt: new Date(), resolvedBy: ctx.userId } : { resolvedAt: null, resolvedBy: null })
    .where(and(eq(approvalComments.id, commentId), eq(approvalComments.variationId, id), isNull(approvalComments.deletedAt)))
    .returning();
  if (!row) throw notFound("Comment");
  return row;
}

/** Authors can delete their own comments (soft delete; the audit log keeps the record). */
export async function deleteComment(ctx: AuthContext, id: string, commentId: string) {
  const v = await loadVariation(ctx, id);
  const db = await getDb();
  const [c] = await db.select().from(approvalComments).where(and(eq(approvalComments.id, commentId), eq(approvalComments.variationId, id), isNull(approvalComments.deletedAt)));
  if (!c) throw notFound("Comment");
  if (c.authorId !== ctx.userId) throw forbidden("Only the author can delete a comment.");
  await db.update(approvalComments).set({ deletedAt: new Date() }).where(eq(approvalComments.id, commentId));
  await recordAudit(ctx, { action: "creative.comment_delete", entityType: "creative", entityId: id, companyId: v.companyId, previousValue: { commentId } });
}

// ── Read models ──────────────────────────────────────────────────────────────

/** Assignments, history and comments for the review screen (the creative itself comes from getCreative). */
export async function getApprovalState(ctx: AuthContext, id: string) {
  const v = await loadVariation(ctx, id);
  const db = await getDb();
  const [assignments, history, comments] = await Promise.all([
    db
      .select({ id: approvalAssignments.id, assigneeId: approvalAssignments.assigneeId, name: users.name, email: users.email, status: approvalAssignments.status, message: approvalAssignments.message, dueAt: approvalAssignments.dueAt, assignedAt: approvalAssignments.assignedAt, decidedAt: approvalAssignments.decidedAt, overdue: sql<boolean>`(${approvalAssignments.status} = 'pending' and ${approvalAssignments.dueAt} < now())` })
      .from(approvalAssignments)
      .innerJoin(users, eq(users.id, approvalAssignments.assigneeId))
      .where(eq(approvalAssignments.variationId, id))
      .orderBy(asc(approvalAssignments.assignedAt)),
    db.select().from(creativeApprovals).where(eq(creativeApprovals.variationId, id)).orderBy(desc(creativeApprovals.createdAt)),
    db.select().from(approvalComments).where(and(eq(approvalComments.variationId, id), isNull(approvalComments.deletedAt))).orderBy(asc(approvalComments.createdAt)),
  ]);
  const access = await getAccess(ctx);
  return {
    id: v.id,
    approvalStatus: v.approvalStatus,
    currentVersionNo: v.currentVersionNo,
    approvedVersionNo: v.approvedVersionNo,
    approvedAt: v.approvedAt,
    submittedAt: v.submittedAt,
    assignments,
    history,
    comments,
    can: {
      approve: can(access, "creatives.approve", v.companyId),
      reject: can(access, "creatives.reject", v.companyId),
      assign: can(access, "creatives.assign", v.companyId),
      comment: (["creatives.generate", "creatives.approve", "creatives.reject", "creatives.assign"] as const).some((p) => can(access, p, v.companyId)),
      replace: (["creatives.generate", "creatives.approve", "creatives.reject"] as const).some((p) => can(access, p, v.companyId)),
      edit: can(access, "creatives.generate", v.companyId),
    },
  };
}

export const approvalListQuery = z.object({
  tab: z.enum(["mine", "pending", "approved", "rejected", "revision_requested", "draft"]).default("mine"),
  companyId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});

async function scope(ctx: AuthContext) {
  await authorizeAnywhere(ctx, "creatives.view");
  return companiesWithPermission(ctx, "creatives.view");
}

/** Approval Center lists. "mine" = creatives waiting on the caller's review. */
export async function listApprovals(ctx: AuthContext, raw: unknown = {}) {
  const q = approvalListQuery.parse(raw ?? {});
  const s = await scope(ctx);
  if (s !== "all" && !s.length) return { items: [], total: 0, page: q.page, pageSize: q.pageSize };
  const db = await getDb();
  const cv = creativeVariations;
  const conds: SQL[] = [eq(cv.organizationId, ctx.organizationId), isNull(cv.deletedAt), eq(cv.generationStatus, "completed")];
  if (s !== "all") conds.push(inArray(cv.companyId, s));
  if (q.companyId) conds.push(eq(cv.companyId, q.companyId));
  if (q.tab === "mine") {
    conds.push(eq(cv.approvalStatus, "pending"));
    conds.push(sql`exists (select 1 from approval_assignments aa where aa.variation_id = ${cv.id} and aa.assignee_id = ${ctx.userId} and aa.status = 'pending')`);
  } else conds.push(eq(cv.approvalStatus, q.tab));
  if (q.q) {
    const like = `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    conds.push(sql`(${cv.title} ilike ${like} or ${cv.headline} ilike ${like})`);
  }
  const where = and(...conds);
  const [rows, [count]] = await Promise.all([
    db
      .select({ v: cv, companyName: companies.name })
      .from(cv)
      .innerJoin(companies, eq(companies.id, cv.companyId))
      .where(where)
      .orderBy(desc(q.tab === "approved" ? cv.approvedAt : cv.updatedAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    db.select({ n: sql<number>`count(*)::int` }).from(cv).where(where),
  ]);
  const ids = rows.map((r) => r.v.id);
  const [assigns, lastEvents] = ids.length
    ? await Promise.all([
        db
          .select({ variationId: approvalAssignments.variationId, name: users.name, status: approvalAssignments.status, assignedAt: approvalAssignments.assignedAt, dueAt: approvalAssignments.dueAt })
          .from(approvalAssignments)
          .innerJoin(users, eq(users.id, approvalAssignments.assigneeId))
          .where(inArray(approvalAssignments.variationId, ids)),
        db
          .selectDistinctOn([creativeApprovals.variationId], { variationId: creativeApprovals.variationId, event: creativeApprovals.event, actorName: creativeApprovals.actorName, feedback: creativeApprovals.feedback, createdAt: creativeApprovals.createdAt })
          .from(creativeApprovals)
          .where(inArray(creativeApprovals.variationId, ids))
          .orderBy(creativeApprovals.variationId, desc(creativeApprovals.createdAt)),
      ])
    : [[], []];
  const items = await Promise.all(
    rows.map(async ({ v, companyName }) => {
      const assets = await versionAssets(db, v.id, v.currentVersionNo);
      const mine = assigns.filter((a) => a.variationId === v.id);
      return {
        id: v.id,
        title: v.title,
        headline: v.headline,
        creativeType: v.creativeType,
        companyId: v.companyId,
        companyName,
        approvalStatus: v.approvalStatus,
        versionNo: v.currentVersionNo,
        approvedVersionNo: v.approvedVersionNo,
        thumbnailMediaId: assets[0]?.mediaId ?? null,
        sizes: [...new Set(assets.map((a) => a.sizeKey))],
        reviewers: mine.map((a) => ({ name: a.name, status: a.status })),
        assignedAt: mine.reduce<Date | null>((m, a) => (!m || a.assignedAt > m ? a.assignedAt : m), null) ?? v.submittedAt,
        dueAt: mine.find((a) => a.dueAt)?.dueAt ?? null,
        overdue: mine.some((a) => a.status === "pending" && a.dueAt !== null && a.dueAt.getTime() < Date.now()),
        lastEvent: lastEvents.find((e) => e.variationId === v.id) ?? null,
        updatedAt: v.updatedAt,
      };
    }),
  );
  return { items, total: count?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

/** Per-company counts for the dashboard cards + the caller's own queue size. */
export async function approvalSummary(ctx: AuthContext) {
  const s = await scope(ctx);
  if (s !== "all" && !s.length) return { mine: 0, companies: [] };
  const db = await getDb();
  const cv = creativeVariations;
  const conds: SQL[] = [eq(companies.organizationId, ctx.organizationId), isNull(companies.deletedAt)];
  if (s !== "all") conds.push(inArray(companies.id, s));
  const rows = await db
    .select({
      companyId: companies.id,
      companyName: companies.name,
      hasLogo: sql<boolean>`${companies.logoKey} is not null`,
      pending: sql<number>`count(${cv.id}) filter (where ${cv.approvalStatus} = 'pending')::int`,
      approved: sql<number>`count(${cv.id}) filter (where ${cv.approvalStatus} = 'approved')::int`,
      rejected: sql<number>`count(${cv.id}) filter (where ${cv.approvalStatus} = 'rejected')::int`,
      revision: sql<number>`count(${cv.id}) filter (where ${cv.approvalStatus} = 'revision_requested')::int`,
      draft: sql<number>`count(${cv.id}) filter (where ${cv.approvalStatus} = 'draft')::int`,
    })
    .from(companies)
    .leftJoin(cv, and(eq(cv.companyId, companies.id), isNull(cv.deletedAt), eq(cv.generationStatus, "completed")))
    .where(and(...conds))
    .groupBy(companies.id, companies.name, companies.logoKey)
    .orderBy(companies.name);
  const [mine] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(approvalAssignments)
    .innerJoin(cv, eq(cv.id, approvalAssignments.variationId))
    .where(and(eq(approvalAssignments.assigneeId, ctx.userId), eq(approvalAssignments.status, "pending"), eq(cv.approvalStatus, "pending"), isNull(cv.deletedAt), ...(s === "all" ? [] : [inArray(cv.companyId, s)])));
  return { mine: mine?.n ?? 0, companies: rows };
}

export const historyQuery = z.object({ companyId: z.uuid().optional(), event: z.enum(APPROVAL_EVENTS).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) });

/** Approval history across visible companies (auditable trail; the audit log has the full record). */
export async function approvalHistory(ctx: AuthContext, raw: unknown = {}) {
  const q = historyQuery.parse(raw ?? {});
  const s = await scope(ctx);
  if (s !== "all" && !s.length) return [];
  const db = await getDb();
  const conds: SQL[] = [eq(creativeApprovals.organizationId, ctx.organizationId)];
  if (s !== "all") conds.push(inArray(creativeApprovals.companyId, s));
  if (q.companyId) conds.push(eq(creativeApprovals.companyId, q.companyId));
  if (q.event) conds.push(eq(creativeApprovals.event, q.event));
  return db
    .select({ h: creativeApprovals, title: creativeVariations.title, companyName: companies.name })
    .from(creativeApprovals)
    .innerJoin(creativeVariations, eq(creativeVariations.id, creativeApprovals.variationId))
    .innerJoin(companies, eq(companies.id, creativeApprovals.companyId))
    .where(and(...conds))
    .orderBy(desc(creativeApprovals.createdAt))
    .limit(q.limit);
}

/** Counts for dashboards (scope = visible companies or one company). */
export async function creativeCounts(organizationId: string, companyIds: "all" | string[]) {
  const db = await getDb();
  const conds: SQL[] = [eq(creativeVariations.organizationId, organizationId), isNull(creativeVariations.deletedAt), eq(creativeVariations.generationStatus, "completed")];
  if (companyIds !== "all") conds.push(companyIds.length ? inArray(creativeVariations.companyId, companyIds) : sql`false`);
  const [r] = await db
    .select({ total: sql<number>`count(*)::int`, pending: sql<number>`count(*) filter (where ${creativeVariations.approvalStatus} = 'pending')::int` })
    .from(creativeVariations)
    .where(and(...conds));
  return { generated: r?.total ?? 0, pending: r?.pending ?? 0 };
}
