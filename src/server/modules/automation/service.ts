import "server-only";
import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { automationRecommendations, automationRuns, automationWorkflows, companies, users } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere, authorizeCompany, can, companiesWithPermission, getAccess } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import { storage } from "@/server/modules/storage";
import { runMetaAction } from "@/server/modules/meta/operations";
import { computeNextRun, workflowSchema } from "@/lib/automation-catalog";
import { enqueueRun } from "./events";
import { metaActionFor } from "./engine";

/**
 * Automation management. Company-scoped workflows need `automation.manage` in that company; organization-wide
 * workflows (company = all) need it org-wide. Runs execute as the workflow owner (last person to save it) with
 * their current permissions. Automatic spend-affecting actions need an explicit opt-in by a user who can publish
 * and manage budgets; editing the workflow afterwards switches that opt-in off again.
 */

type Workflow = typeof automationWorkflows.$inferSelect;

async function authorizeScope(ctx: AuthContext, companyId: string | null, permission: "automation.manage" | "budgets.manage" | "campaigns.publish" | "campaigns.edit" = "automation.manage") {
  if (companyId) {
    await authorizeCompany(ctx, permission, companyId);
    return;
  }
  const access = await getAccess(ctx);
  if (!can(access, permission)) throw forbidden(permission === "automation.manage" ? "Organization-wide automations need the 'Manage automations' permission org-wide." : undefined);
}

async function loadWorkflow(ctx: AuthContext, id: string) {
  const db = await getDb();
  const [wf] = await db.select().from(automationWorkflows).where(and(eq(automationWorkflows.id, id), eq(automationWorkflows.organizationId, ctx.organizationId), isNull(automationWorkflows.deletedAt)));
  if (!wf) throw notFound("Workflow");
  const access = await getAccess(ctx);
  if (wf.companyId ? !can(access, "automation.manage", wf.companyId) : !can(access, "automation.manage")) {
    if (wf.companyId && !(access.accessAll || access.memberCompanyIds.has(wf.companyId))) throw notFound("Workflow");
    throw forbidden();
  }
  return wf;
}

function nextRunFor(trigger: Workflow["trigger"], enabled: boolean) {
  return enabled && trigger.type === "schedule" ? computeNextRun(trigger.schedule, new Date()) : null;
}

const toDTO = (w: Workflow) => w;

export async function listWorkflows(ctx: AuthContext) {
  await authorizeAnywhere(ctx, "automation.manage");
  const scope = await companiesWithPermission(ctx, "automation.manage");
  const access = await getAccess(ctx);
  const db = await getDb();
  const conds: SQL[] = [eq(automationWorkflows.organizationId, ctx.organizationId), isNull(automationWorkflows.deletedAt)];
  const visible: SQL[] = [];
  if (can(access, "automation.manage")) visible.push(isNull(automationWorkflows.companyId));
  if (scope === "all") visible.push(sql`${automationWorkflows.companyId} is not null`);
  else if (scope.length) visible.push(inArray(automationWorkflows.companyId, scope));
  if (!visible.length) return [];
  conds.push(or(...visible)!);
  const rows = await db
    .select({ w: automationWorkflows, companyName: companies.name, ownerName: users.name, lastStatus: sql<string | null>`(select status from automation_runs r where r.workflow_id = ${automationWorkflows.id} order by r.created_at desc limit 1)` })
    .from(automationWorkflows)
    .leftJoin(companies, eq(companies.id, automationWorkflows.companyId))
    .leftJoin(users, eq(users.id, automationWorkflows.ownerId))
    .where(and(...conds))
    .orderBy(desc(automationWorkflows.updatedAt));
  return rows.map((r) => ({ ...toDTO(r.w), companyName: r.companyName, ownerName: r.ownerName, lastStatus: r.lastStatus }));
}

export async function getWorkflow(ctx: AuthContext, id: string) {
  const wf = await loadWorkflow(ctx, id);
  const db = await getDb();
  const [runs, [owner], [enabler]] = await Promise.all([
    db.select().from(automationRuns).where(eq(automationRuns.workflowId, id)).orderBy(desc(automationRuns.createdAt)).limit(20),
    wf.ownerId ? db.select({ name: users.name }).from(users).where(eq(users.id, wf.ownerId)) : Promise.resolve([]),
    wf.spendEnabledBy ? db.select({ name: users.name }).from(users).where(eq(users.id, wf.spendEnabledBy)) : Promise.resolve([]),
  ]);
  const access = await getAccess(ctx);
  const spendPerms = (["campaigns.edit", "campaigns.publish", "budgets.manage"] as const).every((p) => (wf.companyId ? can(access, p, wf.companyId) : can(access, p)));
  return { workflow: toDTO(wf), runs, ownerName: owner?.name ?? null, spendEnabledByName: enabler?.name ?? null, canEnableSpend: spendPerms };
}

export async function createWorkflow(ctx: AuthContext, raw: unknown) {
  const data = workflowSchema.parse(raw);
  await authorizeScope(ctx, data.companyId);
  const db = await getDb();
  const [row] = await db
    .insert(automationWorkflows)
    .values({ organizationId: ctx.organizationId, companyId: data.companyId, name: data.name, description: data.description ?? null, templateKey: data.templateKey ?? null, trigger: data.trigger, actions: data.actions, isEnabled: data.isEnabled, nextRunAt: nextRunFor(data.trigger, data.isEnabled), ownerId: ctx.userId, createdBy: ctx.userId })
    .returning();
  await recordAudit(ctx, { action: "automation.create", entityType: "automation_workflow", entityId: row!.id, companyId: data.companyId, newValue: { name: data.name, trigger: data.trigger, actions: data.actions.map((a) => a.type) } });
  return row!;
}

export async function updateWorkflow(ctx: AuthContext, id: string, raw: unknown) {
  const cur = await loadWorkflow(ctx, id);
  const data = workflowSchema.parse(raw);
  await authorizeScope(ctx, data.companyId);
  const db = await getDb();
  // Any change re-baselines trust: the editor becomes the owner and automatic spend changes switch off.
  const changedBehaviour = JSON.stringify([cur.trigger, cur.actions, cur.companyId]) !== JSON.stringify([data.trigger, data.actions, data.companyId]);
  const [row] = await db
    .update(automationWorkflows)
    .set({
      companyId: data.companyId,
      name: data.name,
      description: data.description ?? null,
      trigger: data.trigger,
      actions: data.actions,
      isEnabled: data.isEnabled,
      nextRunAt: nextRunFor(data.trigger, data.isEnabled),
      ownerId: ctx.userId,
      ...(changedBehaviour || cur.ownerId !== ctx.userId ? { allowsSpendChanges: false, spendEnabledBy: null, spendEnabledAt: null } : {}),
    })
    .where(eq(automationWorkflows.id, id))
    .returning();
  await recordAudit(ctx, {
    action: "automation.update",
    entityType: "automation_workflow",
    entityId: id,
    companyId: data.companyId,
    previousValue: { trigger: cur.trigger, actions: cur.actions.map((a) => a.type), isEnabled: cur.isEnabled, allowsSpendChanges: cur.allowsSpendChanges },
    newValue: { trigger: data.trigger, actions: data.actions.map((a) => a.type), isEnabled: data.isEnabled, allowsSpendChanges: row!.allowsSpendChanges },
  });
  return row!;
}

export async function setWorkflowEnabled(ctx: AuthContext, id: string, enabled: boolean) {
  const cur = await loadWorkflow(ctx, id);
  const db = await getDb();
  const [row] = await db.update(automationWorkflows).set({ isEnabled: enabled, nextRunAt: nextRunFor(cur.trigger, enabled) }).where(eq(automationWorkflows.id, id)).returning();
  await recordAudit(ctx, { action: enabled ? "automation.enable" : "automation.disable", entityType: "automation_workflow", entityId: id, companyId: cur.companyId });
  return row!;
}

/** Opt in/out of automatic pause / budget-decrease actions. Opting in needs edit + publish + budget permissions in scope. */
export async function setSpendChanges(ctx: AuthContext, id: string, raw: unknown) {
  const { enabled } = z.object({ enabled: z.boolean(), acknowledge: z.literal(true).optional() }).parse(raw);
  const cur = await loadWorkflow(ctx, id);
  const db = await getDb();
  if (enabled) {
    const { acknowledge } = z.object({ acknowledge: z.literal(true, { message: "Confirm that you understand automatic changes affect live campaigns" }) }).parse(raw);
    void acknowledge;
    for (const p of ["campaigns.edit", "campaigns.publish", "budgets.manage"] as const) await authorizeScope(ctx, cur.companyId, p);
    if (!cur.actions.some((a) => a.type === "analyze_performance" && ((a.params.autoApply as { pause?: boolean; budgetDecrease?: boolean } | undefined)?.pause || (a.params.autoApply as { budgetDecrease?: boolean } | undefined)?.budgetDecrease))) {
      throw badRequest("Turn on 'apply automatically' for pausing or budget decreases in an 'Analyse performance' action first.");
    }
  }
  const [row] = await db
    .update(automationWorkflows)
    .set(enabled ? { allowsSpendChanges: true, spendEnabledBy: ctx.userId, spendEnabledAt: new Date() } : { allowsSpendChanges: false, spendEnabledBy: null, spendEnabledAt: null })
    .where(eq(automationWorkflows.id, id))
    .returning();
  await recordAudit(ctx, { action: enabled ? "automation.spend_enable" : "automation.spend_disable", entityType: "automation_workflow", entityId: id, companyId: cur.companyId, newValue: { allowsSpendChanges: enabled } });
  return row!;
}

export async function deleteWorkflow(ctx: AuthContext, id: string) {
  const cur = await loadWorkflow(ctx, id);
  const db = await getDb();
  await db.update(automationWorkflows).set({ deletedAt: new Date(), isEnabled: false, nextRunAt: null }).where(eq(automationWorkflows.id, id));
  await recordAudit(ctx, { action: "automation.delete", entityType: "automation_workflow", entityId: id, companyId: cur.companyId, previousValue: { name: cur.name } });
}

/** Manual run (any trigger type). Event-style actions that need a creative are skipped without one. */
export async function runWorkflowNow(ctx: AuthContext, id: string, raw: unknown = {}) {
  const cur = await loadWorkflow(ctx, id);
  const { companyId, creativeId } = z.object({ companyId: z.uuid().optional(), creativeId: z.uuid().optional() }).parse(raw ?? {});
  if (!cur.isEnabled) throw conflict("Enable the workflow before running it.");
  const runCompany = cur.companyId ?? companyId ?? null;
  if (runCompany) await authorizeCompany(ctx, "automation.manage", runCompany);
  const run = await enqueueRun(ctx.organizationId, id, "manual", { companyId: runCompany, actorId: ctx.userId, ...(creativeId ? { creativeId } : {}) }, runCompany, ctx.userId);
  await recordAudit(ctx, { action: "automation.run_now", entityType: "automation_workflow", entityId: id, companyId: runCompany });
  return run;
}

// ── Runs ─────────────────────────────────────────────────────────────────────

export const runListQuery = z.object({ workflowId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) });

export async function listRuns(ctx: AuthContext, raw: unknown = {}) {
  const q = runListQuery.parse(raw ?? {});
  const wfs = await listWorkflows(ctx);
  const ids = wfs.map((w) => w.id).filter((x) => !q.workflowId || x === q.workflowId);
  if (!ids.length) return [];
  const db = await getDb();
  const rows = await db.select().from(automationRuns).where(inArray(automationRuns.workflowId, ids)).orderBy(desc(automationRuns.createdAt)).limit(q.limit);
  const names = new Map(wfs.map((w) => [w.id, w.name]));
  return rows.map((r) => ({ ...r, artifacts: r.artifacts.map(({ key: _k, ...a }) => a), workflowName: names.get(r.workflowId) ?? "" }));
}

/** Run detail: visible to workflow managers, or to report readers with analytics access to the run's whole scope. */
export async function getRun(ctx: AuthContext, id: string) {
  const db = await getDb();
  const [run] = await db.select().from(automationRuns).where(and(eq(automationRuns.id, id), eq(automationRuns.organizationId, ctx.organizationId)));
  if (!run) throw notFound("Run");
  const [wf] = await db.select().from(automationWorkflows).where(eq(automationWorkflows.id, run.workflowId));
  const access = await getAccess(ctx);
  const manager = wf && (wf.companyId ? can(access, "automation.manage", wf.companyId) : can(access, "automation.manage"));
  const reader = run.companyId ? can(access, "analytics.view", run.companyId) : access.accessAll && can(access, "analytics.view");
  if (!manager && !reader) {
    if (run.companyId && !(access.accessAll || access.memberCompanyIds.has(run.companyId))) throw notFound("Run");
    throw forbidden();
  }
  const recs = await db
    .select({ r: automationRecommendations, companyName: companies.name, decidedByName: users.name })
    .from(automationRecommendations)
    .leftJoin(companies, eq(companies.id, automationRecommendations.companyId))
    .leftJoin(users, eq(users.id, automationRecommendations.decidedBy))
    .where(eq(automationRecommendations.runId, id))
    .orderBy(desc(automationRecommendations.createdAt));
  return { run: { ...run, artifacts: run.artifacts.map(({ key: _k, ...a }) => a) }, workflowName: wf?.name ?? "", recommendations: reader || manager ? recs : [], canManage: Boolean(manager) };
}

export async function getRunArtifact(ctx: AuthContext, id: string, index: number) {
  const db = await getDb();
  const [run] = await db.select().from(automationRuns).where(and(eq(automationRuns.id, id), eq(automationRuns.organizationId, ctx.organizationId)));
  if (!run) throw notFound("Run");
  const access = await getAccess(ctx);
  // Reports contain the whole scope's data: require analytics access to all of it plus export permission.
  const ok = run.companyId ? can(access, "analytics.view", run.companyId) && can(access, "data.export", run.companyId) : access.accessAll && can(access, "analytics.view") && can(access, "data.export");
  if (!ok) throw forbidden("You need analytics and export access to the whole scope of this report.");
  const a = run.artifacts[index];
  if (!a) throw notFound("File");
  const data = await storage().get(a.key);
  if (!data) throw notFound("File");
  return { data, filename: a.filename, mimeType: a.mimeType };
}

// ── Recommendations ──────────────────────────────────────────────────────────

export const recListQuery = z.object({ status: z.enum(["open", "applied", "dismissed", "expired", "failed"]).default("open"), companyId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(100) });

export async function listRecommendations(ctx: AuthContext, raw: unknown = {}) {
  const q = recListQuery.parse(raw ?? {});
  await authorizeAnywhere(ctx, "campaigns.view");
  const scope = await companiesWithPermission(ctx, "campaigns.view");
  const access = await getAccess(ctx);
  const db = await getDb();
  const conds: SQL[] = [eq(automationRecommendations.organizationId, ctx.organizationId), eq(automationRecommendations.status, q.status)];
  const vis: SQL[] = [];
  if (scope === "all") vis.push(sql`${automationRecommendations.companyId} is not null`);
  else if (scope.length) vis.push(inArray(automationRecommendations.companyId, scope));
  if (access.accessAll && can(access, "campaigns.view")) vis.push(isNull(automationRecommendations.companyId));
  if (!vis.length) return [];
  conds.push(or(...vis)!);
  if (q.companyId) conds.push(eq(automationRecommendations.companyId, q.companyId));
  return db
    .select({ r: automationRecommendations, companyName: companies.name, decidedByName: users.name })
    .from(automationRecommendations)
    .leftJoin(companies, eq(companies.id, automationRecommendations.companyId))
    .leftJoin(users, eq(users.id, automationRecommendations.decidedBy))
    .where(and(...conds))
    .orderBy(desc(automationRecommendations.createdAt))
    .limit(q.limit);
}

async function loadRec(ctx: AuthContext, id: string) {
  const db = await getDb();
  const [rec] = await db.select().from(automationRecommendations).where(and(eq(automationRecommendations.id, id), eq(automationRecommendations.organizationId, ctx.organizationId)));
  const access = await getAccess(ctx);
  const visible = rec && (rec.companyId ? can(access, "campaigns.view", rec.companyId) : access.accessAll && can(access, "campaigns.view"));
  if (!rec || !visible) throw notFound("Recommendation");
  return rec;
}

/**
 * Apply a recommendation through the normal Meta action path. Budget changes come back with
 * `confirmation_required` (spend warning) and must be resent with the token after the user confirms.
 */
export async function applyRecommendation(ctx: AuthContext, id: string, raw: unknown = {}) {
  const { confirmationToken } = z.object({ confirmationToken: z.string().max(200).optional() }).parse(raw ?? {});
  const rec = await loadRec(ctx, id);
  if (rec.status !== "open") throw conflict(`This recommendation is already ${rec.status}.`);
  const body = metaActionFor(rec);
  const res = await runMetaAction(ctx, confirmationToken ? { ...body, confirmationToken } : body);
  if (res.status === "confirmation_required") return res;
  const db = await getDb();
  await db.update(automationRecommendations).set({ status: "applied", decidedBy: ctx.userId, decidedAt: new Date(), resultMessage: "Applied manually" }).where(eq(automationRecommendations.id, id));
  await recordAudit(ctx, { action: "automation.recommendation_apply", entityType: "automation_recommendation", entityId: id, companyId: rec.companyId, newValue: { kind: rec.kind, targetId: rec.targetId, params: rec.params } });
  return { status: "applied" as const };
}

export async function dismissRecommendation(ctx: AuthContext, id: string) {
  const rec = await loadRec(ctx, id);
  if (rec.status !== "open") throw conflict(`This recommendation is already ${rec.status}.`);
  const access = await getAccess(ctx);
  if (!(rec.companyId ? can(access, "campaigns.edit", rec.companyId) : can(access, "campaigns.edit"))) throw forbidden();
  const db = await getDb();
  await db.update(automationRecommendations).set({ status: "dismissed", decidedBy: ctx.userId, decidedAt: new Date() }).where(eq(automationRecommendations.id, id));
  await recordAudit(ctx, { action: "automation.recommendation_dismiss", entityType: "automation_recommendation", entityId: id, companyId: rec.companyId });
}
