import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, isNull, lte, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import {
  adSets,
  ads,
  aiGenerationJobs,
  automationRecommendations,
  automationRuns,
  automationWorkflows,
  campaigns,
  companies,
  creativeVariations,
  metaAdAccounts,
  organizations,
  users,
  type RecommendationKind,
  type RunStep,
} from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { can, canAnywhere, getAccess, loadAccessProfile } from "@/server/modules/rbac/access";
import type { PermissionKey } from "@/server/modules/rbac/permissions";
import { recordAudit } from "@/server/modules/audit/service";
import { notify } from "@/server/modules/notifications/service";
import { AppError } from "@/server/http/errors";
import { storage } from "@/server/modules/storage";
import { autoSubmit } from "@/server/modules/approvals/service";
import { createDraft } from "@/server/modules/publishing/service";
import { syncAdAccount } from "@/server/modules/meta/sync";
import { fetchLiveCampaignBudget, runMetaAction } from "@/server/modules/meta/operations";
import { analyticsBreakdown } from "@/server/modules/analytics/service";
import { analyticsPdf } from "@/server/modules/analytics/pdf";
import { askAnalytics } from "@/server/modules/analytics/assistant";
import { ACTION_SCHEMAS, computeNextRun, scheduleSchema, type ActionType } from "@/lib/automation-catalog";
import { enqueueRun } from "./events";
import type { z } from "zod";

type Workflow = typeof automationWorkflows.$inferSelect;
type Run = typeof automationRuns.$inferSelect;
type Job = typeof aiGenerationJobs.$inferSelect;

interface RunState {
  run: Run;
  workflow: Workflow;
  ctx: AuthContext;
  companyId: string | null;
  payload: Record<string, unknown>;
  vars: Record<string, string>;
  outputs: { reportReady?: boolean; recommendations?: number; draftId?: string };
}

const MAX_AUTO_CHANGES_PER_RUN = 10;

async function userContext(userId: string | null, organizationId: string): Promise<AuthContext | null> {
  if (!userId) return null;
  const db = await getDb();
  const [u] = await db.select().from(users).where(and(eq(users.id, userId), eq(users.organizationId, organizationId)));
  if (!u || u.status !== "active" || u.deletedAt) return null;
  return { userId: u.id, organizationId: u.organizationId, email: u.email, name: u.name };
}

/** Recipients: active users holding any of the permissions in the company (or org-wide when no company), plus explicit users and the actor. */
async function resolveRecipients(st: RunState, p: z.infer<(typeof ACTION_SCHEMAS)["notify"]>, extraFilter?: (ctx: Awaited<ReturnType<typeof loadAccessProfile>>) => boolean) {
  const db = await getDb();
  const candidates = await db.select({ id: users.id }).from(users).where(and(eq(users.organizationId, st.workflow.organizationId), eq(users.status, "active"), isNull(users.deletedAt)));
  const wanted = new Set<string>([...p.userIds, ...(p.includeActor && typeof st.payload.actorId === "string" ? [st.payload.actorId] : [])]);
  const out: string[] = [];
  for (const c of candidates) {
    const profile = await loadAccessProfile(db, c.id);
    const inScope = st.companyId ? profile.accessAll || profile.memberCompanyIds.has(st.companyId) : true;
    if (!inScope) continue;
    const byPerm = p.permissions.some((perm) => (st.companyId ? can(profile, perm as PermissionKey, st.companyId) : can(profile, perm as PermissionKey)));
    if (!(byPerm || wanted.has(c.id))) continue;
    if (extraFilter && !extraFilter(profile)) continue;
    out.push(c.id);
    if (out.length >= 50) break;
  }
  return out;
}

const render = (s: string, vars: Record<string, string>) => s.replace(/\{\{\s*([a-z_.]+)\s*\}\}/gi, (_, k: string) => vars[k] ?? "");

/** Report links only go to people allowed to see the whole report scope. */
function canSeeScope(profile: Awaited<ReturnType<typeof loadAccessProfile>>, companyId: string | null) {
  return companyId ? can(profile, "analytics.view", companyId) : profile.accessAll && can(profile, "analytics.view");
}

// ── Actions ──────────────────────────────────────────────────────────────────

type Exec = (st: RunState, params: Record<string, unknown>) => Promise<{ message: string; output?: Record<string, unknown>; skipped?: boolean }>;

const ACTIONS: Record<ActionType, Exec> = {
  async notify(st, raw) {
    const p = ACTION_SCHEMAS.notify.parse(raw);
    const report = st.outputs.reportReady;
    const recipients = await resolveRecipients(st, p, report ? (prof) => canSeeScope(prof, st.companyId) : undefined);
    if (!recipients.length) return { message: "No matching recipients", skipped: true };
    const link =
      st.outputs.draftId
        ? `/publishing/${st.outputs.draftId}`
        : report || st.outputs.recommendations !== undefined
          ? `/automation/runs/${st.run.id}`
          : typeof st.payload.creativeId === "string"
            ? `/approvals/${st.payload.creativeId}`
            : `/automation/runs/${st.run.id}`;
    await notify(
      recipients.map((userId) => ({
        organizationId: st.workflow.organizationId,
        userId,
        companyId: st.companyId,
        type: "automation.notify",
        title: render(p.title, st.vars).slice(0, 200),
        body: p.body ? render(p.body, st.vars).slice(0, 1000) : `Automation: ${st.workflow.name}`,
        link,
        email: p.email,
      })),
    );
    return { message: `Notified ${recipients.length} user(s)`, output: { recipients: recipients.length } };
  },

  async submit_for_approval(st) {
    const id = st.payload.creativeId as string | undefined;
    if (!id) return { message: "Event has no creative", skipped: true };
    const db = await getDb();
    const [v] = await db.select().from(creativeVariations).where(and(eq(creativeVariations.id, id), eq(creativeVariations.organizationId, st.workflow.organizationId), isNull(creativeVariations.deletedAt)));
    if (!v) return { message: "Creative no longer exists", skipped: true };
    if (v.approvalStatus !== "draft") return { message: `Creative is already ${v.approvalStatus}`, skipped: true };
    if (!can(await getAccess(st.ctx), "creatives.assign", v.companyId)) throw new AppError("forbidden", "The workflow owner can't assign approvals for this company.");
    await autoSubmit(st.ctx, v);
    const [after] = await db.select({ s: creativeVariations.approvalStatus }).from(creativeVariations).where(eq(creativeVariations.id, id));
    return after?.s === "pending" ? { message: "Assigned to the company's approver" } : { message: "No eligible approver for this company", skipped: true };
  },

  async create_ad_draft(st) {
    const id = st.payload.creativeId as string | undefined;
    if (!id) return { message: "Event has no creative", skipped: true };
    const d = await createDraft(st.ctx, { creativeId: id });
    st.outputs.draftId = d.id;
    return { message: "Ad draft created (nothing published)", output: { draftId: d.id } };
  },

  async sync_meta(st) {
    const db = await getDb();
    const access = await getAccess(st.ctx);
    const conds = [eq(metaAdAccounts.organizationId, st.workflow.organizationId)];
    if (st.companyId) conds.push(eq(metaAdAccounts.companyId, st.companyId));
    const accts = (await db.select().from(metaAdAccounts).where(and(...conds))).filter((a) => (a.companyId ? can(access, "campaigns.view", a.companyId) : access.accessAll && can(access, "campaigns.view")));
    let ok = 0;
    const errors: string[] = [];
    for (const a of accts) {
      try {
        await syncAdAccount(st.ctx, a.id);
        ok++;
      } catch (e) {
        errors.push(`${a.name}: ${e instanceof Error ? e.message : "failed"}`);
      }
    }
    if (!accts.length) return { message: "No ad accounts in scope", skipped: true };
    if (errors.length && !ok) throw new AppError("upstream_error", errors.join("; ").slice(0, 500));
    return { message: `Synced ${ok}/${accts.length} ad account(s)${errors.length ? ` — ${errors.length} failed` : ""}`, output: { synced: ok, failed: errors.length } };
  },

  async generate_report(st, raw) {
    const p = ACTION_SCHEMAS.generate_report.parse(raw);
    const db = await getDb();
    const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, st.workflow.organizationId));
    const { bytes, filename } = await analyticsPdf(st.ctx, { days: p.days, ...(st.companyId ? { companyId: st.companyId } : {}) }, { organizationName: org?.name ?? "", scopeLabel: st.vars["company.name"] || "All companies" });
    const key = `org/${st.workflow.organizationId}/automation/${st.run.id}/${randomUUID()}.pdf`;
    await storage().put(key, Buffer.from(bytes), "application/pdf");
    const artifacts = [...st.run.artifacts, { key, filename, mimeType: "application/pdf" }];
    let summary: string | null = null;
    if (p.includeAiSummary) {
      try {
        const a = await askAnalytics(st.ctx, { question: "Summarise performance for this period versus the previous one: key changes, best and worst campaigns, and the top 3 actions to consider.", days: p.days, companyId: st.companyId ?? undefined });
        summary = a.answer;
      } catch (e) {
        summary = `AI summary unavailable: ${e instanceof Error ? e.message : "error"}`;
      }
    }
    await db.update(automationRuns).set({ artifacts }).where(eq(automationRuns.id, st.run.id));
    st.run.artifacts = artifacts;
    st.outputs.reportReady = true;
    st.vars["report.summary"] = summary ?? "";
    return { message: `Report generated (${p.days} days)${summary ? " with AI summary" : ""}`, output: { filename, ...(summary ? { aiSummary: summary.slice(0, 4000) } : {}) } };
  },

  async analyze_performance(st, raw) {
    const p = ACTION_SCHEMAS.analyze_performance.parse(raw);
    const created = await analyzeAndRecommend(st, p);
    st.outputs.recommendations = created.created;
    st.vars["recommendations.count"] = String(created.created);
    return { message: `${created.created} new recommendation(s)${created.autoApplied ? `, ${created.autoApplied} applied automatically` : ""}${created.ai ? " (incl. AI review)" : ""}`, output: created };
  },
};

// ── Performance analysis (Workflow E) ───────────────────────────────────────

type AnalyzeParams = z.infer<(typeof ACTION_SCHEMAS)["analyze_performance"]>;

async function analyzeAndRecommend(st: RunState, p: AnalyzeParams) {
  const db = await getDb();
  const { rows } = await analyticsBreakdown(st.ctx, { days: p.days, by: p.level, limit: 500, ...(st.companyId ? { companyId: st.companyId } : {}) });
  // Average CPL per currency (the baseline for "high CPL" / "scale" rules).
  const avg = new Map<string, number>();
  for (const cur of new Set(rows.map((r) => r.currency ?? "?"))) {
    const rs = rows.filter((r) => (r.currency ?? "?") === cur);
    const spend = rs.reduce((s, r) => s + r.spend, 0);
    const leads = rs.reduce((s, r) => s + r.leads, 0);
    if (leads) avg.set(cur, spend / leads);
  }
  const open = await db
    .select({ targetId: automationRecommendations.targetId, kind: automationRecommendations.kind })
    .from(automationRecommendations)
    .where(and(eq(automationRecommendations.organizationId, st.workflow.organizationId), eq(automationRecommendations.status, "open")));
  const exists = (id: string | null, kind: string) => open.some((o) => o.targetId === id && o.kind === kind);
  type Rec = { kind: RecommendationKind; level: "campaign" | "ad"; targetId: string | null; targetName: string; companyId: string | null; params: Record<string, unknown>; rationale: string; metrics: Record<string, unknown>; source: "rule" | "ai" };
  const recs: Rec[] = [];

  for (const r of rows) {
    const id = /^[0-9a-f-]{36}$/.test(r.key) ? r.key : null;
    if (!id || r.spend < p.minSpend) continue;
    const local =
      p.level === "campaign"
        ? (await db.select().from(campaigns).where(eq(campaigns.id, id)))[0]
        : (await db.select({ a: ads, s: adSets }).from(ads).leftJoin(adSets, eq(adSets.id, ads.adSetId)).where(eq(ads.id, id)))[0];
    if (!local) continue;
    const status = p.level === "campaign" ? (local as typeof campaigns.$inferSelect).effectiveStatus ?? (local as typeof campaigns.$inferSelect).status : (local as { a: typeof ads.$inferSelect }).a.effectiveStatus ?? (local as { a: typeof ads.$inferSelect }).a.status;
    if (status !== "ACTIVE") continue;
    const companyId = p.level === "campaign" ? (local as typeof campaigns.$inferSelect).companyId : (local as { a: typeof ads.$inferSelect }).a.companyId;
    const base = avg.get(r.currency ?? "?");
    const metrics = { spend: r.spend, leads: r.leads, cpl: r.cpl, ctr: r.ctr, impressions: r.impressions, currency: r.currency, avgCpl: base ?? null, days: p.days };
    const pauseKind: RecommendationKind = p.level === "campaign" ? "pause_campaign" : "pause_ad";
    const camp = p.level === "campaign" ? (local as typeof campaigns.$inferSelect) : null;
    const budget = camp?.dailyBudget ?? null;
    const money = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v.toFixed(2)} ${r.currency ?? ""}`.trim());

    if (r.leads === 0 && r.conversions === 0 && r.spend >= p.zeroLeadSpend) {
      recs.push({ kind: pauseKind, level: p.level, targetId: id, targetName: r.label, companyId, params: {}, rationale: `Spent ${money(r.spend)} in ${p.days} days with no leads or conversions.`, metrics, source: "rule" });
      continue;
    }
    const high = r.cpl !== null && ((base && r.cpl > base * (1 + p.cplAboveAvgPct / 100)) || (p.maxCpl !== null && r.cpl > p.maxCpl));
    if (high) {
      // A "decrease" must actually be lower than today's budget (no minimum floor that could raise it).
      const proposed = budget ? Math.floor(budget * (1 - p.budgetChangePct / 100)) : 0;
      if (budget && proposed > 0 && proposed < budget) {
        recs.push({ kind: "budget_decrease", level: "campaign", targetId: id, targetName: r.label, companyId, params: { currentDailyBudget: budget, proposedDailyBudget: proposed, pct: -p.budgetChangePct }, rationale: `CPL ${money(r.cpl)} vs average ${money(base)} — reduce daily budget by ${p.budgetChangePct}%.`, metrics, source: "rule" });
      } else {
        recs.push({ kind: p.level === "ad" ? "pause_ad" : "investigate", level: p.level, targetId: id, targetName: r.label, companyId, params: {}, rationale: `CPL ${money(r.cpl)} is well above the average ${money(base)}.${p.level === "campaign" ? " Budgets are set on ad sets — review them in Meta Ads Manager." : ""}`, metrics, source: "rule" });
      }
      continue;
    }
    if (p.minCtr !== null && r.impressions >= p.minImpressions && r.ctr !== null && r.ctr < p.minCtr) {
      recs.push({ kind: "refresh_creative", level: p.level, targetId: id, targetName: r.label, companyId, params: {}, rationale: `CTR ${r.ctr.toFixed(2)}% on ${r.impressions.toLocaleString("en-US")} impressions is below ${p.minCtr}% — test new creatives.`, metrics, source: "rule" });
      continue;
    }
    if (budget && base && r.cpl !== null && r.leads >= p.scaleMinLeads && r.cpl < base * (1 - p.scaleCplBelowAvgPct / 100)) {
      const proposed = Math.round(budget * (1 + p.budgetChangePct / 100));
      recs.push({ kind: "budget_increase", level: "campaign", targetId: id, targetName: r.label, companyId, params: { currentDailyBudget: budget, proposedDailyBudget: proposed, pct: p.budgetChangePct }, rationale: `CPL ${money(r.cpl)} is ${Math.round((1 - r.cpl / base) * 100)}% below average with ${r.leads} leads — consider +${p.budgetChangePct}% budget.`, metrics, source: "rule" });
    }
  }

  let ai = false;
  if (p.includeAi) {
    try {
      const a = await askAnalytics(st.ctx, { question: "Which campaigns or ads should be paused, scaled or given new creatives? Only recommend changes supported by the data.", days: p.days, companyId: st.companyId ?? undefined });
      ai = Boolean(a.provider);
      const map: Record<string, RecommendationKind> = { pause: "pause_campaign", scale_up: "budget_increase", reduce_budget: "budget_decrease", refresh_creative: "refresh_creative", test_new_creative: "refresh_creative" };
      for (const r of a.recommendations) {
        const kind = map[r.type] ?? "investigate";
        // AI suggestions are always advisory: we don't map them onto Meta objects for one-click/automatic changes.
        recs.push({ kind: kind === "budget_increase" || kind === "budget_decrease" || kind === "pause_campaign" ? "investigate" : kind, level: "campaign", targetId: null, targetName: r.target.slice(0, 200), companyId: st.companyId, params: { aiType: r.type, confidence: r.confidence }, rationale: `${r.suggestedAction} — ${r.rationale}`.slice(0, 1000), metrics: {}, source: "ai" });
      }
    } catch (e) {
      console.warn("[automation] AI review failed", e instanceof Error ? e.message : e);
    }
  }

  let created = 0;
  let autoApplied = 0;
  const expiresAt = new Date(Date.now() + 7 * 86400_000);
  for (const r of recs) {
    if (r.targetId && exists(r.targetId, r.kind)) continue;
    const [row] = await db
      .insert(automationRecommendations)
      .values({ organizationId: st.workflow.organizationId, companyId: r.companyId, workflowId: st.workflow.id, runId: st.run.id, source: r.source, kind: r.kind, level: r.level, targetId: r.targetId, targetName: r.targetName, params: r.params, rationale: r.rationale, metrics: r.metrics, expiresAt })
      .returning();
    created++;
    const autoOk =
      st.workflow.allowsSpendChanges &&
      r.source === "rule" &&
      autoApplied < MAX_AUTO_CHANGES_PER_RUN &&
      ((p.autoApply.pause && (r.kind === "pause_ad" || r.kind === "pause_campaign")) || (p.autoApply.budgetDecrease && r.kind === "budget_decrease"));
    if (autoOk && row) {
      const res = await applyRecommendationAutomatically(st, row);
      if (res) autoApplied++;
    }
  }
  return { created, autoApplied, ai, checked: rows.length };
}

/**
 * Guarded automatic change (pause / budget decrease only). Runs as the user who enabled spend changes,
 * with their *current* permissions, through the same Meta action path (and audit) as a manual change.
 */
async function applyRecommendationAutomatically(st: RunState, rec: typeof automationRecommendations.$inferSelect) {
  const db = await getDb();
  const enabler = await userContext(st.workflow.spendEnabledBy, st.workflow.organizationId);
  const done = async (status: "applied" | "failed", message: string) => {
    await db.update(automationRecommendations).set({ status, autoApplied: status === "applied", resultMessage: message.slice(0, 500), decidedBy: enabler?.userId ?? null, decidedAt: new Date() }).where(eq(automationRecommendations.id, rec.id));
  };
  if (!enabler) {
    await done("failed", "Automatic changes are enabled by a user who is no longer active.");
    return false;
  }
  try {
    const body = metaActionFor(rec);
    if (rec.kind === "budget_decrease") {
      // The analysis used the local mirror; Meta may have changed since the last sync. Only lower spend:
      // the new budget must be below the *live* budget, otherwise leave it for a person to decide.
      const live = await fetchLiveCampaignBudget(enabler, rec.targetId!);
      const proposed = Number(rec.params.proposedDailyBudget);
      if (!live.dailyBudget || !(proposed > 0) || proposed >= live.dailyBudget) {
        await done("failed", "Not applied: the live Meta budget differs from the analysed one, so this wouldn't be a decrease. Review it manually.");
        return false;
      }
    }
    const first = await runMetaAction(enabler, body);
    if (first.status === "confirmation_required") {
      // Pre-authorised by the user who enabled spend changes on this workflow (decreases only).
      await runMetaAction(enabler, { ...body, confirmationToken: (first as { confirmationToken: string }).confirmationToken });
    }
    await done("applied", "Applied automatically");
    await recordAudit(enabler, { action: "automation.auto_apply", entityType: "automation_recommendation", entityId: rec.id, companyId: rec.companyId, newValue: { kind: rec.kind, targetId: rec.targetId, params: rec.params, workflowId: st.workflow.id, runId: st.run.id } });
    return true;
  } catch (e) {
    await done("failed", e instanceof Error ? e.message : "failed");
    return false;
  }
}

/** Translate a recommendation into a Meta action body (budgets are minor units). */
export function metaActionFor(rec: typeof automationRecommendations.$inferSelect): Record<string, unknown> & { action: string } {
  if (!rec.targetId) throw new AppError("bad_request", "This recommendation isn't linked to a campaign or ad; act on it in Meta Ads Manager.");
  if (rec.kind === "pause_ad" || rec.kind === "pause_campaign") return { action: "set_status", level: rec.kind === "pause_ad" ? "ad" : "campaign", id: rec.targetId, status: "PAUSED" };
  if (rec.kind === "budget_decrease" || rec.kind === "budget_increase") return { action: "update_budget", level: "campaign", id: rec.targetId, dailyBudget: Number(rec.params.proposedDailyBudget) };
  throw new AppError("bad_request", "This recommendation has no automatic action; review it manually.");
}

// ── Run execution ────────────────────────────────────────────────────────────

export async function executeRun(runId: string) {
  const db = await getDb();
  const [run] = await db.select().from(automationRuns).where(eq(automationRuns.id, runId));
  if (!run) throw new AppError("not_found", "Run not found");
  const [wf] = await db.select().from(automationWorkflows).where(eq(automationWorkflows.id, run.workflowId));
  const finish = async (status: Run["status"], steps: RunStep[], error: string | null = null) => {
    await db.update(automationRuns).set({ status, steps, error, finishedAt: new Date() }).where(eq(automationRuns.id, runId));
    if (wf) await db.update(automationWorkflows).set({ lastRunAt: new Date() }).where(eq(automationWorkflows.id, wf.id));
    return { status, steps: steps.length };
  };
  if (!wf || wf.deletedAt || !wf.isEnabled) return finish("skipped", [], "Workflow is disabled or deleted.");
  const ctx = await userContext(wf.ownerId, wf.organizationId);
  if (!ctx) return finish("failed", [], "The workflow owner is no longer active. Open the workflow and save it to take ownership.");
  const access = await getAccess(ctx);
  if (run.companyId && !(access.accessAll || access.memberCompanyIds.has(run.companyId))) return finish("skipped", [], "The workflow owner can't access this company.");
  if (!(run.companyId ? can(access, "automation.manage", run.companyId) : canAnywhere(access, "automation.manage"))) return finish("failed", [], "The workflow owner no longer has the 'Manage automations' permission.");
  await db.update(automationRuns).set({ status: "running", startedAt: new Date() }).where(eq(automationRuns.id, runId));

  const vars: Record<string, string> = { "workflow.name": wf.name, "company.name": "All companies", "creative.title": "", "recommendations.count": "0" };
  if (run.companyId) vars["company.name"] = (await db.select({ n: companies.name }).from(companies).where(eq(companies.id, run.companyId)))[0]?.n ?? "";
  const creativeId = run.triggerPayload.creativeId as string | undefined;
  if (creativeId) vars["creative.title"] = (await db.select({ t: creativeVariations.title }).from(creativeVariations).where(eq(creativeVariations.id, creativeId)))[0]?.t ?? "";
  const st: RunState = { run, workflow: wf, ctx, companyId: run.companyId, payload: run.triggerPayload, vars, outputs: {} };

  const steps: RunStep[] = [];
  for (const a of wf.actions) {
    const startedAt = new Date().toISOString();
    try {
      const res = await ACTIONS[a.type as ActionType](st, a.params);
      steps.push({ type: a.type, status: res.skipped ? "skipped" : "succeeded", message: res.message, output: res.output, startedAt, finishedAt: new Date().toISOString() });
    } catch (e) {
      steps.push({ type: a.type, status: "failed", message: (e instanceof Error ? e.message : "failed").slice(0, 500), startedAt, finishedAt: new Date().toISOString() });
    }
    await db.update(automationRuns).set({ steps }).where(eq(automationRuns.id, runId));
  }
  const failed = steps.filter((s) => s.status === "failed").length;
  const status: Run["status"] = failed === 0 ? (steps.every((s) => s.status === "skipped") ? "skipped" : "succeeded") : failed === steps.length ? "failed" : "partial";
  await recordAudit(ctx, { action: "automation.run", entityType: "automation_run", entityId: runId, companyId: run.companyId, newValue: { workflowId: wf.id, status, trigger: run.triggerType } });
  return finish(status, steps, failed ? steps.find((s) => s.status === "failed")!.message : null);
}

// ── Scheduler ────────────────────────────────────────────────────────────────

/** Queue runs for scheduled workflows that are due; advances next_run_at atomically (multi-worker safe). */
export async function scheduleAutomations(now = new Date()) {
  const db = await getDb();
  const due = await db
    .select()
    .from(automationWorkflows)
    .where(and(eq(automationWorkflows.isEnabled, true), isNull(automationWorkflows.deletedAt), sql`${automationWorkflows.trigger}->>'type' = 'schedule'`, lte(automationWorkflows.nextRunAt, now)));
  let n = 0;
  for (const wf of due) {
    const sched = scheduleSchema.safeParse((wf.trigger as { schedule?: unknown }).schedule);
    if (!sched.success) continue;
    const next = computeNextRun(sched.data, now);
    const [claimed] = await db
      .update(automationWorkflows)
      .set({ nextRunAt: next })
      .where(and(eq(automationWorkflows.id, wf.id), eq(automationWorkflows.nextRunAt, wf.nextRunAt!)))
      .returning({ id: automationWorkflows.id });
    if (!claimed) continue;
    await enqueueRun(wf.organizationId, wf.id, "schedule", { scheduledFor: wf.nextRunAt!.toISOString() }, wf.companyId, null);
    n++;
  }
  return n;
}

/** Mark open recommendations past their expiry. */
export async function expireRecommendations(now = new Date()) {
  const db = await getDb();
  await db.update(automationRecommendations).set({ status: "expired" }).where(and(eq(automationRecommendations.status, "open"), lte(automationRecommendations.expiresAt, now)));
}

async function runAutomationJob(job: Job) {
  const { runId } = job.input as { runId?: string };
  if (!runId) throw new AppError("bad_request", "Missing run id");
  return (await executeRun(runId)) as unknown as Record<string, unknown>;
}

export const AUTOMATION_JOB_HANDLERS = {
  "automation.run": { label: "Automation", notify: false, runSystem: runAutomationJob },
};

