import "server-only";
import { and, asc, eq, inArray, isNull, max, min, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { campaigns, companies, creativeAssets, creativeVersions, metaAdAccounts } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere, companiesWithAllPermissions, companiesWithPermission } from "@/server/modules/rbac/access";
import { badRequest } from "@/server/http/errors";

/**
 * Analytics over the synced Meta insights mirror (reporting_snapshots + insight_breakdowns).
 * - Scope: companies where the caller holds `analytics.view` (unlinked accounts only for org-wide access).
 * - Money is never summed across currencies: every aggregate is grouped by account currency.
 * - Reach/frequency are sums of daily values (Meta's unique reach can't be re-aggregated) — labelled approximate.
 */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const analyticsFilterSchema = z
  .object({
    days: z.coerce.number().int().min(1).max(400).optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    companyId: z.uuid().optional(),
    adAccountId: z.uuid().optional(),
    campaignId: z.uuid().optional(),
    adSetId: z.uuid().optional(),
    adId: z.uuid().optional(),
    objective: z.string().max(40).regex(/^[A-Z_]+$/).optional(),
    status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
    platform: z.enum(["facebook", "instagram", "audience_network", "messenger"]).optional(),
    placement: z.string().max(60).regex(/^[a-z_]+$/).optional(),
  })
  .refine((f) => !(f.from && f.to) || f.from <= f.to, { message: "Start date must be before end date", path: ["from"] });

export type AnalyticsFilter = z.infer<typeof analyticsFilterSchema>;

export const DIMENSIONS = ["total", "day", "week", "month", "company", "account", "campaign", "adset", "ad", "creative", "objective", "platform", "placement"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export interface Totals {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  leads: number;
  conversions: number;
  conversionValue: number;
  engagement: number;
  videoViews: number;
}

/** Derived ratios; null when the denominator is zero (never fabricated). */
export function derive(t: Totals) {
  return {
    ctr: t.impressions ? (t.clicks / t.impressions) * 100 : null,
    linkCtr: t.impressions ? (t.linkClicks / t.impressions) * 100 : null,
    cpc: t.clicks ? t.spend / t.clicks : null,
    cpm: t.impressions ? (t.spend / t.impressions) * 1000 : null,
    cpl: t.leads ? t.spend / t.leads : null,
    costPerConversion: t.conversions ? t.spend / t.conversions : null,
    conversionRate: t.linkClicks ? ((t.conversions + t.leads) / t.linkClicks) * 100 : null,
    frequency: t.reach ? t.impressions / t.reach : null,
    roas: t.spend && t.conversionValue ? t.conversionValue / t.spend : null,
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * 86400_000));

export function resolveRange(f: AnalyticsFilter, today = iso(new Date())) {
  const to = f.to ?? today;
  const from = f.from ?? addDays(to, -((f.days ?? 30) - 1));
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400_000) + 1;
  if (days > 400) throw badRequest("Date ranges are limited to 400 days.");
  return { from, to, days, prevFrom: addDays(from, -days), prevTo: addDays(from, -1) };
}

/** Report options: exports only include companies where the caller also holds data.export. */
export interface ScopeOptions {
  forExport?: boolean;
}

async function scope(ctx: AuthContext, opts: ScopeOptions = {}) {
  await authorizeAnywhere(ctx, "analytics.view");
  if (!opts.forExport) return companiesWithPermission(ctx, "analytics.view");
  await authorizeAnywhere(ctx, "data.export");
  return companiesWithAllPermissions(ctx, ["analytics.view", "data.export"]);
}

type Source = "campaign" | "ad" | "placement";

function pickSource(f: AnalyticsFilter, by: Dimension): Source {
  const placement = Boolean(f.platform || f.placement) || by === "platform" || by === "placement";
  const adLevel = Boolean(f.adSetId || f.adId) || by === "adset" || by === "ad" || by === "creative";
  if (placement && adLevel) throw badRequest("Placement breakdowns are available at campaign level; remove the ad set / ad filter or the placement filter.");
  return placement ? "placement" : adLevel ? "ad" : "campaign";
}

const m = (k: keyof Totals) => sql.raw(`coalesce(sum(coalesce((f.metrics->>'${k}')::numeric, 0)), 0)::float8`);
const METRIC_SQL = sql`${m("spend")} as spend, ${m("impressions")} as impressions, ${m("reach")} as reach, ${m("clicks")} as clicks, ${m("linkClicks")} as link_clicks, ${m("leads")} as leads, ${m("conversions")} as conversions, ${m("conversionValue")} as conversion_value, ${m("engagement")} as engagement, ${m("videoViews")} as video_views`;

/** FROM clause producing a fact table `f` plus joined campaign `c`, account `acc`, company `co` (+ ad `a`, ad set `s`, creative `cr`, `cv`). */
function fromClause(ctx: AuthContext, source: Source) {
  const org = ctx.organizationId;
  if (source === "placement") {
    return sql`(select b.organization_id, b.company_id, b.ad_account_id, b.campaign_meta_id, b.day, b.platform, b.position, b.metrics from insight_breakdowns b where b.organization_id = ${org}) f
      left join campaigns c on c.organization_id = f.organization_id and c.meta_campaign_id = f.campaign_meta_id
      join meta_ad_accounts acc on acc.id = f.ad_account_id
      left join companies co on co.id = f.company_id`;
  }
  if (source === "ad") {
    return sql`(select r.organization_id, r.company_id, r.ad_account_id, r.entity_meta_id as ad_meta_id, r.day, r.metrics from reporting_snapshots r where r.organization_id = ${org} and r.level = 'ad') f
      left join ads a on a.organization_id = f.organization_id and a.meta_ad_id = f.ad_meta_id
      left join ad_sets s on s.id = a.ad_set_id
      left join campaigns c on c.id = s.campaign_id
      left join ad_creatives cr on cr.organization_id = f.organization_id and cr.meta_creative_id = a.meta_creative_id
      left join creative_variations cv on cv.id = cr.creative_variation_id
      join meta_ad_accounts acc on acc.id = f.ad_account_id
      left join companies co on co.id = f.company_id`;
  }
  return sql`(select r.organization_id, r.company_id, r.ad_account_id, r.entity_meta_id as campaign_meta_id, r.day, r.metrics from reporting_snapshots r where r.organization_id = ${org} and r.level = 'campaign') f
    left join campaigns c on c.organization_id = f.organization_id and c.meta_campaign_id = f.campaign_meta_id
    join meta_ad_accounts acc on acc.id = f.ad_account_id
    left join companies co on co.id = f.company_id`;
}

function whereClause(f: AnalyticsFilter, s: "all" | string[], range: { from: string; to: string }, source: Source) {
  const conds: SQL[] = [sql`f.day between ${range.from} and ${range.to}`];
  if (s !== "all") conds.push(s.length ? sql`f.company_id in (${sql.join(s.map((x) => sql`${x}`), sql`, `)})` : sql`false`);
  if (f.companyId) conds.push(sql`f.company_id = ${f.companyId}`);
  if (f.adAccountId) conds.push(sql`f.ad_account_id = ${f.adAccountId}`);
  if (f.campaignId) conds.push(sql`c.id = ${f.campaignId}`);
  if (f.objective) conds.push(sql`c.objective = ${f.objective}`);
  if (f.status) conds.push(sql`c.status = ${f.status}`);
  if (source === "ad") {
    if (f.adSetId) conds.push(sql`s.id = ${f.adSetId}`);
    if (f.adId) conds.push(sql`a.id = ${f.adId}`);
  }
  if (source === "placement") {
    if (f.platform) conds.push(sql`f.platform = ${f.platform}`);
    if (f.placement) conds.push(sql`f.position = ${f.placement}`);
  }
  return sql.join(conds, sql` and `);
}

const DIM_SQL: Record<Exclude<Dimension, "total">, { key: SQL; label: SQL; extra?: SQL }> = {
  day: { key: sql`f.day::text`, label: sql`f.day::text` },
  week: { key: sql`date_trunc('week', f.day)::date::text`, label: sql`date_trunc('week', f.day)::date::text` },
  month: { key: sql`to_char(date_trunc('month', f.day), 'YYYY-MM')`, label: sql`to_char(date_trunc('month', f.day), 'YYYY-MM')` },
  company: { key: sql`coalesce(co.id::text, 'unlinked')`, label: sql`coalesce(co.name, 'Unlinked account')` },
  account: { key: sql`acc.id::text`, label: sql`acc.name`, extra: sql`max(acc.act_id) as meta_id` },
  campaign: { key: sql`coalesce(c.id::text, f.campaign_meta_id)`, label: sql`coalesce(c.name, f.campaign_meta_id)`, extra: sql`max(c.meta_campaign_id) as meta_id, max(c.objective) as objective, max(c.status) as status, max(c.effective_status) as effective_status, max(co.name) as company_name` },
  adset: { key: sql`coalesce(s.id::text, 'unknown')`, label: sql`coalesce(s.name, 'Unknown ad set')`, extra: sql`max(s.meta_ad_set_id) as meta_id, max(s.status) as status, max(c.name) as campaign_name, max(co.name) as company_name` },
  ad: { key: sql`coalesce(a.id::text, f.ad_meta_id)`, label: sql`coalesce(a.name, f.ad_meta_id)`, extra: sql`max(a.meta_ad_id) as meta_id, max(a.status) as status, max(a.effective_status) as effective_status, max(c.name) as campaign_name, max(co.name) as company_name` },
  creative: {
    key: sql`coalesce(cv.id::text, a.meta_creative_id, f.ad_meta_id)`,
    label: sql`coalesce(cv.title, cr.name, a.name, f.ad_meta_id)`,
    extra: sql`max(cv.id::text) as creative_variation_id, max(cr.creative_version_no) as creative_version_no, max(co.name) as company_name, count(distinct a.id)::int as ads`,
  },
  objective: { key: sql`coalesce(c.objective, 'UNKNOWN')`, label: sql`coalesce(c.objective, 'Unknown')` },
  platform: { key: sql`f.platform`, label: sql`f.platform` },
  placement: { key: sql`f.platform || ':' || f.position`, label: sql`f.platform || ' · ' || replace(f.position, '_', ' ')` },
};

type Row = Record<string, unknown>;
function rowsOf(res: unknown): Row[] {
  return Array.isArray(res) ? (res as Row[]) : (((res as { rows?: Row[] }).rows ?? []) as Row[]);
}

function toTotals(r: Row): Totals {
  const n = (k: string) => Number(r[k] ?? 0) || 0;
  return { spend: n("spend"), impressions: n("impressions"), reach: n("reach"), clicks: n("clicks"), linkClicks: n("link_clicks"), leads: n("leads"), conversions: n("conversions"), conversionValue: n("conversion_value"), engagement: n("engagement"), videoViews: n("video_views") };
}

export const SORTABLE = ["spend", "impressions", "clicks", "leads", "conversions", "ctr", "cpc", "cpm", "cpl", "roas", "label", "key"] as const;

async function aggregate(ctx: AuthContext, f: AnalyticsFilter, by: Dimension, range: { from: string; to: string }, opts: ScopeOptions = {}) {
  const s = await scope(ctx, opts);
  if (s !== "all" && !s.length) return [];
  const source = pickSource(f, by);
  const db = await getDb();
  const dim = by === "total" ? null : DIM_SQL[by];
  const keyCols = dim ? sql`${dim.key} as key, ${dim.label} as label,` : sql`'total' as key, 'Total' as label,`;
  const extra = dim?.extra ? sql`, ${dim.extra}` : sql``;
  const group = dim ? sql`group by 1, 2, acc.currency` : sql`group by acc.currency`;
  const res = await db.execute(sql`select ${keyCols} acc.currency as currency, ${METRIC_SQL} ${extra} from ${fromClause(ctx, source)} where ${whereClause(f, s, range, source)} ${group}`);
  return rowsOf(res).map((r) => {
    const totals = toTotals(r);
    const { key, label, currency, spend: _s, impressions: _i, reach: _r, clicks: _c, link_clicks: _l, leads: _le, conversions: _co, conversion_value: _cv, engagement: _e, video_views: _v, ...rest } = r;
    return { key: String(key), label: String(label ?? key), currency: (currency as string | null) ?? null, ...totals, ...derive(totals), ...rest };
  });
}

export type BreakdownRow = Awaited<ReturnType<typeof aggregate>>[number];

/** KPI totals (per currency) for the range and the previous period, plus the daily series. */
export async function analyticsOverview(ctx: AuthContext, raw: unknown = {}, opts: ScopeOptions = {}) {
  const f = analyticsFilterSchema.parse(raw ?? {});
  const range = resolveRange(f);
  const [totals, previous, series] = await Promise.all([
    aggregate(ctx, f, "total", range, opts),
    aggregate(ctx, f, "total", { from: range.prevFrom, to: range.prevTo }, opts),
    aggregate(ctx, f, "day", range, opts),
  ]);
  const currencies = [...new Set(totals.map((t) => t.currency ?? "?"))];
  const freshness = await dataFreshness(ctx, f);
  return {
    range,
    currencies,
    mixedCurrency: currencies.length > 1,
    totals,
    previous,
    series: series.sort((a, b) => a.key.localeCompare(b.key)),
    freshness,
    source: pickSource(f, "total"),
    notes: ["Reach and frequency are sums of daily values (approximate; Meta's unique reach can't be re-aggregated).", "Data comes from the last Meta sync; recent days can still change as Meta finalises attribution."],
  };
}

export const breakdownQuery = z.object({
  by: z.enum(DIMENSIONS).default("campaign"),
  sort: z.enum(SORTABLE).default("spend"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

/** Rows grouped by a dimension (company / campaign / ad / creative / placement / week / month…). */
export async function analyticsBreakdown(ctx: AuthContext, raw: unknown = {}, opts: ScopeOptions = {}) {
  const f = analyticsFilterSchema.parse(raw ?? {});
  const q = breakdownQuery.parse(raw ?? {});
  const range = resolveRange(f);
  let rows = await aggregate(ctx, f, q.by, range, opts);
  const time = q.by === "day" || q.by === "week" || q.by === "month";
  const sortKey = time && q.sort === "spend" && !("sort" in ((raw as object) ?? {})) ? "key" : q.sort;
  rows.sort((a, b) => {
    const av = (a as Record<string, unknown>)[sortKey];
    const bv = (b as Record<string, unknown>)[sortKey];
    if (av === bv) return 0;
    if (av === null || av === undefined) return 1;
    if (bv === null || bv === undefined) return -1;
    const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
    return (time && sortKey === "key" ? 1 : q.dir === "asc" ? 1 : -1) * cmp;
  });
  rows = rows.slice(0, q.limit);
  if (q.by === "creative") rows = await withThumbnails(rows);
  return { by: q.by, range, rows, currencies: [...new Set(rows.map((r) => r.currency ?? "?"))] };
}

/** Attach a thumbnail (first asset of the published version) to app-made creatives. */
async function withThumbnails(rows: BreakdownRow[]) {
  const ids = rows.map((r) => (r as Record<string, unknown>).creative_variation_id as string | null).filter((x): x is string => Boolean(x));
  if (!ids.length) return rows;
  const db = await getDb();
  const assets = await db
    .select({ variationId: creativeAssets.variationId, versionNo: creativeVersions.versionNo, mediaId: creativeAssets.mediaId, role: creativeAssets.role })
    .from(creativeAssets)
    .innerJoin(creativeVersions, eq(creativeVersions.id, creativeAssets.versionId))
    .where(inArray(creativeAssets.variationId, ids))
    .orderBy(asc(creativeAssets.role), asc(creativeAssets.sizeKey));
  return rows.map((r) => {
    const rr = r as Record<string, unknown>;
    const v = rr.creative_variation_id as string | null;
    const vn = rr.creative_version_no as number | null;
    const a = v ? (assets.find((x) => x.variationId === v && (!vn || x.versionNo === vn)) ?? assets.find((x) => x.variationId === v)) : undefined;
    return { ...r, thumbnailMediaId: a?.mediaId ?? null };
  });
}

/** Last sync time across the accounts in scope (to label data freshness honestly). */
export async function dataFreshness(ctx: AuthContext, f: AnalyticsFilter = {}) {
  const s = await scope(ctx);
  const db = await getDb();
  const conds: SQL[] = [eq(metaAdAccounts.organizationId, ctx.organizationId)];
  if (s !== "all") conds.push(s.length ? inArray(metaAdAccounts.companyId, s) : sql`false`);
  if (f.companyId) conds.push(eq(metaAdAccounts.companyId, f.companyId));
  if (f.adAccountId) conds.push(eq(metaAdAccounts.id, f.adAccountId));
  const [r] = await db.select({ oldest: min(metaAdAccounts.lastSyncedAt), newest: max(metaAdAccounts.lastSyncedAt), accounts: sql<number>`count(*)::int`, never: sql<number>`count(*) filter (where ${metaAdAccounts.lastSyncedAt} is null)::int` }).from(metaAdAccounts).where(and(...conds));
  return { oldest: r?.oldest ?? null, newest: r?.newest ?? null, accounts: r?.accounts ?? 0, neverSynced: r?.never ?? 0 };
}

/** Values for the filter bar, limited to the caller's analytics scope. */
export async function filterOptions(ctx: AuthContext) {
  const s = await scope(ctx);
  const db = await getDb();
  const compConds: SQL[] = [eq(companies.organizationId, ctx.organizationId), isNull(companies.deletedAt)];
  const acctConds: SQL[] = [eq(metaAdAccounts.organizationId, ctx.organizationId)];
  const campConds: SQL[] = [eq(campaigns.organizationId, ctx.organizationId), sql`coalesce(${campaigns.status}, '') <> 'DELETED'`];
  if (s !== "all") {
    compConds.push(s.length ? inArray(companies.id, s) : sql`false`);
    acctConds.push(s.length ? inArray(metaAdAccounts.companyId, s) : sql`false`);
    campConds.push(s.length ? inArray(campaigns.companyId, s) : sql`false`);
  }
  const [comps, accts, camps, objectives, placements] = await Promise.all([
    db.select({ id: companies.id, name: companies.name }).from(companies).where(and(...compConds)).orderBy(asc(companies.name)),
    db.select({ id: metaAdAccounts.id, name: metaAdAccounts.name, actId: metaAdAccounts.actId, companyId: metaAdAccounts.companyId, currency: metaAdAccounts.currency }).from(metaAdAccounts).where(and(...acctConds)).orderBy(asc(metaAdAccounts.name)),
    db.select({ id: campaigns.id, name: campaigns.name, companyId: campaigns.companyId, adAccountId: campaigns.adAccountId }).from(campaigns).where(and(...campConds)).orderBy(asc(campaigns.name)).limit(500),
    db.selectDistinct({ objective: campaigns.objective }).from(campaigns).where(and(...campConds)),
    db.execute(sql`select distinct platform, position from insight_breakdowns where organization_id = ${ctx.organizationId} order by 1, 2 limit 100`),
  ]);
  return {
    companies: comps,
    adAccounts: accts,
    campaigns: camps,
    objectives: objectives.map((o) => o.objective).filter((x): x is string => Boolean(x)).sort(),
    placements: rowsOf(placements).map((r) => ({ platform: String(r.platform), position: String(r.position) })),
  };
}

// ── CSV export ───────────────────────────────────────────────────────────────

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(4)) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function analyticsCsv(ctx: AuthContext, raw: unknown) {
  const { rows, by, range } = await analyticsBreakdown(ctx, { ...(raw as object), limit: 1000 }, { forExport: true });
  const header = [by, "Currency", "Spend", "Impressions", "Reach (sum of daily)", "Frequency (approx.)", "Clicks", "Link clicks", "CTR %", "CPC", "CPM", "Leads", "Cost per lead", "Conversions", "Cost per conversion", "Conversion rate %", "Conversion value", "ROAS", "Engagement", "Video views"];
  const lines = rows.map((r) =>
    [r.label, r.currency, r.spend, r.impressions, r.reach, r.frequency, r.clicks, r.linkClicks, r.ctr, r.cpc, r.cpm, r.leads, r.cpl, r.conversions, r.costPerConversion, r.conversionRate, r.conversionValue, r.roas, r.engagement, r.videoViews].map(csvCell).join(","),
  );
  return { filename: `apex-analytics-${by}-${range.from}_to_${range.to}.csv`, csv: [header.map(csvCell).join(","), ...lines].join("\r\n") };
}
