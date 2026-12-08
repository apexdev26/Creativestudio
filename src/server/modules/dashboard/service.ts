import "server-only";
import { and, eq, gte, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { aiGenerationJobs, aiProviderConfigs, auditLogs, companies, companyMembers, metaConnections, users } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeCompany, can, companiesWithPermission, getAccess, visibleCompanyScope } from "@/server/modules/rbac/access";
import { recentActivity } from "@/server/modules/audit/service";
import { advertisingSummary } from "@/server/modules/meta/queries";
import { metaConfig } from "@/server/modules/meta/connections";
import { creativeCounts } from "@/server/modules/approvals/service";
import { resolveWorkerMode } from "@/server/modules/ai/worker-mode";

/**
 * A metric is either a real value or explicitly unavailable (its data source is not connected/synced yet).
 * The UI renders unavailable metrics as an empty state — never as a fake number.
 */
export type Metric = { value: number; available: true; currency?: string } | { value: null; available: false; reason: string };
const real = (value: number, currency?: string): Metric => ({ value, available: true, ...(currency ? { currency } : {}) });
const pending = (reason: string): Metric => ({ value: null, available: false, reason });


type Summary = Awaited<ReturnType<typeof advertisingSummary>>;

/** Turn an advertising summary into dashboard metrics, refusing to sum money across currencies. */
function adMetrics(s: Summary) {
  const noAccounts = s.adAccounts === 0;
  const noData = noAccounts ? "Connect a Meta ad account" : "Sync an ad account to load insights";
  const mixed = s.currencies.length > 1;
  const currency = s.currencies[0] ?? undefined;
  const count = (v: number) => (noAccounts ? pending(noData) : real(v));
  const perf = (v: number) => (s.hasInsights ? real(v) : pending(noData));
  const money = (v: number | null) =>
    !s.hasInsights ? pending(noData) : mixed ? pending(`Multiple currencies (${s.currencies.join(", ")}) — filter by company`) : v === null ? pending("No conversions in period") : real(v, currency);
  return {
    connectedMetaAccounts: real(s.adAccounts),
    totalCampaigns: count(s.campaigns.total),
    activeCampaigns: count(s.campaigns.active),
    pausedCampaigns: count(s.campaigns.paused),
    totalSpend: money(s.perf.spend),
    impressions: perf(s.perf.impressions),
    reach: perf(s.perf.reach),
    clicks: perf(s.perf.clicks),
    ctr: s.hasInsights && s.ctr !== null ? real(Number(s.ctr.toFixed(2))) : pending(noData),
    cpc: money(s.cpc),
    cpm: money(s.cpm),
    leads: perf(s.perf.leads),
    costPerLead: money(s.cpl),
    conversions: perf(s.perf.conversions),
    publishedAds: real(s.publishedAds),
  } satisfies Record<string, Metric>;
}

async function resolveScope(ctx: AuthContext, companyId?: string) {
  const access = await getAccess(ctx);
  if (companyId) {
    await authorizeCompany(ctx, "companies.view", companyId);
    return [companyId] as string[];
  }
  return visibleCompanyScope(access);
}

type Scope = "all" | string[];
const intersect = (a: Scope, b: Scope): Scope => (a === "all" ? b : b === "all" ? a : a.filter((id) => b.includes(id)));
const union = (a: Scope, b: Scope): Scope => (a === "all" || b === "all" ? "all" : [...new Set([...a, ...b])]);

/**
 * Dashboard sections follow the permission behind them, not mere company membership: advertising
 * metrics need campaigns.view or analytics.view, recent activity needs audit.view (per company).
 */
async function sectionScopes(ctx: AuthContext, scope: Scope) {
  const [cv, av, au] = await Promise.all([
    companiesWithPermission(ctx, "campaigns.view"),
    companiesWithPermission(ctx, "analytics.view"),
    companiesWithPermission(ctx, "audit.view"),
  ]);
  return { ads: intersect(scope, union(cv, av)), audit: intersect(scope, au) };
}

const NO_AD_ACCESS = "Requires campaign or analytics access";

function withoutAdAccess<T extends Record<string, Metric>>(m: T): T {
  return Object.fromEntries(Object.entries(m).map(([k]) => [k, pending(NO_AD_ACCESS)])) as T;
}

export async function getOverview(ctx: AuthContext, filter: { companyId?: string; days?: number } = {}) {
  const db = await getDb();
  const scope = await resolveScope(ctx, filter.companyId);
  const sections = await sectionScopes(ctx, scope);
  const hasAdScope = sections.ads === "all" || sections.ads.length > 0;
  const companyConds: SQL[] = [eq(companies.organizationId, ctx.organizationId), isNull(companies.deletedAt)];
  if (scope !== "all") companyConds.push(scope.length ? inArray(companies.id, scope) : sql`false`);

  const [[counts], [memberCount], activity, ad, conns, aiConfigs, [jobStats], creative] = await Promise.all([
    db
      .select({ total: sql<number>`count(*)::int`, active: sql<number>`count(*) filter (where ${companies.status} = 'active')::int` })
      .from(companies)
      .where(and(...companyConds)),
    scope === "all"
      ? db.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.organizationId, ctx.organizationId), isNull(users.deletedAt), eq(users.status, "active")))
      : db.select({ n: sql<number>`count(distinct ${companyMembers.userId})::int` }).from(companyMembers).where(scope.length ? inArray(companyMembers.companyId, scope) : sql`false`),
    recentActivity(ctx, sections.audit, 8),
    advertisingSummary(ctx, sections.ads, filter.days ?? 30),
    db.select({ status: metaConnections.status, expiresAt: metaConnections.tokenExpiresAt }).from(metaConnections).where(eq(metaConnections.organizationId, ctx.organizationId)),
    db.select({ status: aiProviderConfigs.status, enabled: aiProviderConfigs.isEnabled }).from(aiProviderConfigs).where(eq(aiProviderConfigs.organizationId, ctx.organizationId)),
    db
      .select({
        queued: sql<number>`count(*) filter (where ${aiGenerationJobs.status} in ('queued','processing'))::int`,
        failed24h: sql<number>`count(*) filter (where ${aiGenerationJobs.status} = 'failed' and ${aiGenerationJobs.updatedAt} > now() - interval '24 hours')::int`,
        stuck: sql<number>`count(*) filter (where ${aiGenerationJobs.status} = 'queued' and ${aiGenerationJobs.runAfter} < now() - interval '10 minutes')::int`,
      })
      .from(aiGenerationJobs)
      .where(eq(aiGenerationJobs.organizationId, ctx.organizationId)),
    creativeCounts(ctx.organizationId, scope),
  ]);
  const enabledAi = aiConfigs.filter((c) => c.enabled);
  const aiStatus =
    enabledAi.length === 0
      ? { status: "not_configured" as const, note: "No AI provider connected" }
      : enabledAi.some((c) => c.status === "error")
        ? { status: "degraded" as const, note: "A provider key failed its last test" }
        : enabledAi.some((c) => c.status === "untested")
          ? { status: "untested" as const, note: "Run Test connection in AI Integrations" }
          : { status: "healthy" as const, note: `${enabledAi.length} provider(s)` };
  const workerMode = resolveWorkerMode();
  const queueStatus =
    workerMode === "off"
      ? { status: "not_configured" as const, note: "Worker disabled (AI_WORKER_MODE=off)" }
      : (jobStats?.stuck ?? 0) > 0
        ? { status: "degraded" as const, note: `${jobStats!.stuck} job(s) waiting >10 min — is the worker running?` }
        : { status: "healthy" as const, note: `${workerMode} worker · ${jobStats?.queued ?? 0} active · ${jobStats?.failed24h ?? 0} failed (24h)` };

  const cfg = metaConfig();
  const activeConns = conns.filter((c) => c.status === "active" && !(c.expiresAt && c.expiresAt < new Date()));
  const metaStatus =
    conns.length === 0
      ? { status: "not_configured" as const, note: cfg.oauthConfigured ? "No Meta connection yet" : "Meta app credentials not set" }
      : activeConns.length === conns.length
        ? { status: "healthy" as const, note: `${conns.length} connection(s)` }
        : { status: "degraded" as const, note: `${conns.length - activeConns.length} connection(s) need reauthorization` };

  return {
    scope: filter.companyId ? "company" : scope === "all" ? "all" : "assigned",
    metrics: {
      totalCompanies: real(counts?.total ?? 0),
      activeCompanies: real(counts?.active ?? 0),
      teamMembers: real(memberCount?.n ?? 0),
      ...(hasAdScope ? adMetrics(ad) : withoutAdAccess(adMetrics(ad))),
      pendingApprovals: real(creative.pending),
      generatedCreatives: real(creative.generated),
    } satisfies Record<string, Metric>,
    trend: hasAdScope ? ad.trend : [],
    hasInsights: hasAdScope && ad.hasInsights,
    currencies: hasAdScope ? ad.currencies : [],
    recentActivity: activity,
    integrations: [
      { key: "database", name: "Database", status: "healthy" as const },
      { key: "meta", name: "Meta Marketing API", ...metaStatus },
      { key: "ai", name: "AI providers", ...aiStatus },
      { key: "queue", name: "Background jobs", ...queueStatus },
    ],
  };
}

/** Daily count of audited actions for the last `days` days (real data — powers the activity chart). */
export async function getActivityTrend(ctx: AuthContext, filter: { companyId?: string } = {}, days = 14) {
  const scope = await resolveScope(ctx, filter.companyId);
  const db = await getDb();
  const since = new Date(Date.now() - (days - 1) * 86400_000);
  since.setUTCHours(0, 0, 0, 0);
  const conds: SQL[] = [eq(auditLogs.organizationId, ctx.organizationId), gte(auditLogs.createdAt, since)];
  if (scope !== "all") conds.push(scope.length ? inArray(auditLogs.companyId, scope) : sql`false`);
  const rows = await db
    .select({ day: sql<string>`to_char(date_trunc('day', ${auditLogs.createdAt} at time zone 'UTC'), 'YYYY-MM-DD')`, n: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(and(...conds))
    .groupBy(sql`1`);
  const byDay = new Map(rows.map((r) => [r.day, r.n]));
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(since.getTime() + i * 86400_000).toISOString().slice(0, 10);
    return { day: d, actions: byDay.get(d) ?? 0 };
  });
}

/** Per-company dashboard (company page) — advertising metrics from that company's linked ad accounts. */
export async function getCompanyDashboard(ctx: AuthContext, companyId: string) {
  const company = await authorizeCompany(ctx, "companies.view", companyId);
  const access = await getAccess(ctx);
  const canAds = can(access, "campaigns.view", companyId) || can(access, "analytics.view", companyId);
  const canAudit = can(access, "audit.view", companyId);
  const db = await getDb();
  const [[members], activity, ad, creative] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(companyMembers).where(eq(companyMembers.companyId, companyId)),
    canAudit ? recentActivity(ctx, [companyId], 10) : Promise.resolve([]),
    advertisingSummary(ctx, canAds ? [companyId] : [], 30),
    creativeCounts(ctx.organizationId, [companyId]),
  ]);
  const m = canAds ? adMetrics(ad) : withoutAdAccess(adMetrics(ad));
  return {
    company: { id: company.id, name: company.name, hasAdAccountId: !!company.metaAdAccountId },
    teamMembers: real(members?.n ?? 0),
    metrics: {
      totalCampaigns: m.totalCampaigns,
      activeCampaigns: m.activeCampaigns,
      pausedCampaigns: m.pausedCampaigns,
      totalSpend: m.totalSpend,
      impressions: m.impressions,
      reach: m.reach,
      clicks: m.clicks,
      ctr: m.ctr,
      cpc: m.cpc,
      cpm: m.cpm,
      leads: m.leads,
      costPerLead: m.costPerLead,
      conversions: m.conversions,
    },
    trend: canAds ? ad.trend : [],
    hasInsights: canAds && ad.hasInsights,
    pendingApprovals: real(creative.pending),
    generatedCreatives: real(creative.generated),
    recentActivity: activity,
  };
}
