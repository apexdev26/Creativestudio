import "server-only";
import { and, eq, gt, inArray, isNull, lte } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { approvalAssignments, creativeVariations, users } from "@/server/db/schema";
import { env } from "@/server/config/env";
import { notify, type NewNotification } from "@/server/modules/notifications/service";
import { recordAudit } from "@/server/modules/audit/service";
import { usersWithPermission } from "@/server/modules/creatives/shared";
import { emitAutomationEvent } from "@/server/modules/automation/events";
import { formatDateTime } from "@/lib/utils";

const link = (id: string) => `/approvals/${id}`;

/**
 * Due-date follow-up for creative reviews (runs from the worker):
 *  1. "Due soon" — a reminder to each pending reviewer APPROVAL_REMINDER_HOURS before the due date.
 *  2. "Overdue" — once the due date passes: a notice to the reviewer, an escalation to whoever assigned
 *     the review and to users who can assign reviews in that company, and an `approval.overdue`
 *     automation event (so workflows can react). Nothing is approved or reassigned automatically.
 * Each assignment is claimed with a conditional update, so concurrent workers never send duplicates;
 * re-assigning or resubmitting resets the flags for the new due date.
 */
export async function processApprovalDeadlines(now = new Date()) {
  const db = await getDb();
  const hours = env().APPROVAL_REMINDER_HOURS;
  const pendingCreative = and(eq(creativeVariations.approvalStatus, "pending"), isNull(creativeVariations.deletedAt));
  let reminded = 0;
  let escalated = 0;

  // 1. Due soon.
  if (hours > 0) {
    const soon = await db
      .select({ a: approvalAssignments, title: creativeVariations.title })
      .from(approvalAssignments)
      .innerJoin(creativeVariations, eq(creativeVariations.id, approvalAssignments.variationId))
      .where(and(eq(approvalAssignments.status, "pending"), isNull(approvalAssignments.remindedAt), gt(approvalAssignments.dueAt, now), lte(approvalAssignments.dueAt, new Date(now.getTime() + hours * 3600_000)), pendingCreative))
      .limit(500);
    for (const { a, title } of soon) {
      const [claimed] = await db.update(approvalAssignments).set({ remindedAt: now }).where(and(eq(approvalAssignments.id, a.id), isNull(approvalAssignments.remindedAt))).returning({ id: approvalAssignments.id });
      if (!claimed) continue;
      reminded++;
      await notify({ organizationId: a.organizationId, userId: a.assigneeId, companyId: a.companyId, type: "approvals.due_soon", title: `Review due ${formatDateTime(a.dueAt)} UTC: "${title}"`, link: link(a.variationId), email: true });
    }
  }

  // 2. Overdue (claim first, then group per creative so each person gets one message per creative).
  const overdue = await db
    .select({ a: approvalAssignments, title: creativeVariations.title })
    .from(approvalAssignments)
    .innerJoin(creativeVariations, eq(creativeVariations.id, approvalAssignments.variationId))
    .where(and(eq(approvalAssignments.status, "pending"), isNull(approvalAssignments.escalatedAt), lte(approvalAssignments.dueAt, now), pendingCreative))
    .limit(500);
  const byCreative = new Map<string, { title: string; organizationId: string; companyId: string; rows: (typeof overdue)[number]["a"][] }>();
  for (const { a, title } of overdue) {
    const [claimed] = await db.update(approvalAssignments).set({ escalatedAt: now }).where(and(eq(approvalAssignments.id, a.id), isNull(approvalAssignments.escalatedAt))).returning({ id: approvalAssignments.id });
    if (!claimed) continue;
    escalated++;
    const g = byCreative.get(a.variationId) ?? { title, organizationId: a.organizationId, companyId: a.companyId, rows: [] };
    g.rows.push(a);
    byCreative.set(a.variationId, g);
  }

  for (const [variationId, g] of byCreative) {
    const assigneeIds = [...new Set(g.rows.map((r) => r.assigneeId))];
    const names = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, assigneeIds));
    const who = names.map((n) => n.name).join(", ");
    const notes: NewNotification[] = assigneeIds.map((userId) => ({
      organizationId: g.organizationId,
      userId,
      companyId: g.companyId,
      type: "approvals.overdue",
      title: `Overdue review: "${g.title}"`,
      body: "The due date for your review has passed. Please approve, reject or request a revision.",
      link: link(variationId),
      email: true,
    }));
    // Escalate to the people who assigned it and to anyone who can (re)assign reviews in this company.
    const assigners = g.rows.map((r) => r.assignedBy).filter((x): x is string => Boolean(x));
    const managers = (await usersWithPermission(g.organizationId, g.companyId, "creatives.assign")).map((u) => u.id);
    const activeAssigners = assigners.length
      ? (await db.select({ id: users.id }).from(users).where(and(inArray(users.id, assigners), eq(users.status, "active"), isNull(users.deletedAt)))).map((u) => u.id)
      : [];
    for (const userId of new Set([...activeAssigners, ...managers])) {
      if (assigneeIds.includes(userId)) continue;
      notes.push({ organizationId: g.organizationId, userId, companyId: g.companyId, type: "approvals.escalated", title: `Review overdue: "${g.title}" (waiting on ${who})`, body: "You can remind the reviewer or assign someone else from the creative's approval page.", link: link(variationId), email: true });
    }
    await notify(notes);
    await recordAudit(null, { organizationId: g.organizationId, companyId: g.companyId, action: "approval.overdue", entityType: "creative", entityId: variationId, newValue: { assignees: assigneeIds, dueAt: g.rows.map((r) => r.dueAt) } });
    await emitAutomationEvent(g.organizationId, "approval.overdue", { companyId: g.companyId, creativeId: variationId });
  }
  return { reminded, escalated, creatives: byCreative.size };
}
