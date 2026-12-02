import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { adSets, ads, campaigns, companies, metaAdAccounts, reportingSnapshots } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere, getAccess } from "@/server/modules/rbac/access";
import { adAccountScope, authorizeAdAccount, permissionScope } from "./assets";
import type { PermissionKey } from "@/server/modules/rbac/permissions";

export const campaignQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  companyId: z.uuid().optional(),
  adAccountId: z.uuid().optional(),
  status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED"]).optional(),
  objective: z.string().max(40).optional(),
  days: z.coerce.number().int().min(1).max(90).optional().default(30),
});

export interface Perf {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  leads: number;
  conversions: number;
}

/** Derived ratios. Return null when the denominator is zero (never fabricate). */
export function ratios(p: Perf) {
  return {
    ctr: p.impressions ? (p.clicks / p.impressions) * 100 : null,
    cpc: p.clicks ? p.spend / p.clicks : null,
    cpm: p.impressions ? (p.spend / p.impressions) * 1000 : null,
    cpl: p.leads ? p.spend / p.leads : null,
    frequency: p.reach ? p.impressions / p.reach : null,
  };
}

const sumMetric = (k: keyof Perf) => sql<number>`coalesce(sum((${reportingSnapshots.metrics}->>${k})::numeric), 0)::float8`;

function sinceDate(days: number) {
  return new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);
}

/** Campaigns visible to the caller with aggregated performance over the last `days`. */
export async function listCampaigns(ctx: AuthContext, raw: unknown = {}, opts: { forExport?: boolean } = {}) {
  const q = campaignQuerySchema.parse(raw ?? {});
  await authorizeAnywhere(ctx, "campaigns.view");
  const p = await getAccess(ctx);
  const db = await getDb();
  // Rows only from companies where the caller holds campaigns.view (+ data.export for exports).
  const perms: PermissionKey[] = opts.forExport ? ["campaigns.view", "data.export"] : ["campaigns.view"];
  const conds: SQL[] = [eq(campaigns.organizationId, ctx.organizationId), await adAccountScope(ctx, campaigns.companyId), await permissionScope(ctx, campaigns.companyId, perms)];
  if (q.adAccountId) {
    await authorizeAdAccount(ctx, "campaigns.view", q.adAccountId);
    conds.push(eq(campaigns.adAccountId, q.adAccountId));
  }
  if (q.companyId) conds.push(eq(campaigns.companyId, q.companyId));
  if (q.status) conds.push(eq(campaigns.status, q.status));
  else conds.push(sql`coalesce(${campaigns.status}, '') <> 'DELETED'`);
  if (q.objective) conds.push(eq(campaigns.objective, q.objective));
  if (q.q) conds.push(ilike(campaigns.name, `%${q.q.replace(/[%_\\]/g, "\\$&")}%`));

  const perf = db
    .select({
      entity: reportingSnapshots.entityMetaId,
      spend: sumMetric("spend").as("spend"),
      impressions: sumMetric("impressions").as("impressions"),
      reach: sumMetric("reach").as("reach"),
      clicks: sumMetric("clicks").as("clicks"),
      linkClicks: sumMetric("linkClicks").as("link_clicks"),
      leads: sumMetric("leads").as("leads"),
      conversions: sumMetric("conversions").as("conversions"),
    })
    .from(reportingSnapshots)
    .where(and(eq(reportingSnapshots.organizationId, ctx.organizationId), eq(reportingSnapshots.level, "campaign"), gte(reportingSnapshots.day, sinceDate(q.days))))
    .groupBy(reportingSnapshots.entityMetaId)
    .as("perf");

  const rows = await db
    .select({
      c: campaigns,
      accountName: metaAdAccounts.name,
      actId: metaAdAccounts.actId,
      currency: metaAdAccounts.currency,
      companyName: companies.name,
      perf: { spend: perf.spend, impressions: perf.impressions, reach: perf.reach, clicks: perf.clicks, linkClicks: perf.linkClicks, leads: perf.leads, conversions: perf.conversions },
    })
    .from(campaigns)
    .innerJoin(metaAdAccounts, eq(metaAdAccounts.id, campaigns.adAccountId))
    .leftJoin(companies, eq(companies.id, campaigns.companyId))
    .leftJoin(perf, eq(perf.entity, campaigns.metaCampaignId))
    .where(and(...conds))
    .orderBy(desc(campaigns.metaUpdatedTime), asc(campaigns.name))
    .limit(1000);

  return rows
    .filter((r) => (r.c.companyId ? p.accessAll || p.memberCompanyIds.has(r.c.companyId) : p.accessAll))
    .map((r) => {
      const perfRow: Perf = {
        spend: Number(r.perf?.spend ?? 0),
        impressions: Number(r.perf?.impressions ?? 0),
        reach: Number(r.perf?.reach ?? 0),
        clicks: Number(r.perf?.clicks ?? 0),
        linkClicks: Number(r.perf?.linkClicks ?? 0),
        leads: Number(r.perf?.leads ?? 0),
        conversions: Number(r.perf?.conversions ?? 0),
      };
      const { raw: _raw, ...c } = r.c;
      return { ...c, accountName: r.accountName, actId: r.actId, currency: r.currency, companyName: r.companyName, perf: perfRow, ...ratios(perfRow) };
    });
}
export type CampaignRow = Awaited<ReturnType<typeof listCampaigns>>[number];

export async function listAdSets(ctx: AuthContext, adAccountId: string, campaignId?: string) {
  await authorizeAdAccount(ctx, "campaigns.view", adAccountId);
  const db = await getDb();
  const conds: SQL[] = [eq(adSets.organizationId, ctx.organizationId), eq(adSets.adAccountId, adAccountId), sql`coalesce(${adSets.status}, '') <> 'DELETED'`];
  if (campaignId) conds.push(eq(adSets.campaignId, campaignId));
  const rows = await db.select({ s: adSets, campaignName: campaigns.name }).from(adSets).leftJoin(campaigns, eq(campaigns.id, adSets.campaignId)).where(and(...conds)).orderBy(asc(adSets.name)).limit(1000);
  return rows.map(({ s, campaignName }) => {
    const { raw: _raw, ...rest } = s;
    return { ...rest, campaignName };
  });
}

export async function listAds(ctx: AuthContext, adAccountId: string, adSetId?: string) {
  await authorizeAdAccount(ctx, "campaigns.view", adAccountId);
  const db = await getDb();
  const conds: SQL[] = [eq(ads.organizationId, ctx.organizationId), eq(ads.adAccountId, adAccountId), sql`coalesce(${ads.status}, '') <> 'DELETED'`];
  if (adSetId) conds.push(eq(ads.adSetId, adSetId));
  const rows = await db.select({ a: ads, adSetName: adSets.name }).from(ads).leftJoin(adSets, eq(adSets.id, ads.adSetId)).where(and(...conds)).orderBy(asc(ads.name)).limit(1000);
  return rows.map(({ a, adSetName }) => {
    const { raw: _raw, ...rest } = a;
    return { ...rest, adSetName };
  });
}

/** CSV export of the campaign list (requires data.export). Formula-injection safe. */
export async function exportCampaignsCsv(ctx: AuthContext, raw: unknown) {
  await authorizeAnywhere(ctx, "data.export");
  const rows = await listCampaigns(ctx, raw, { forExport: true });
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ["Campaign", "Campaign ID", "Company", "Ad account", "Objective", "Status", "Effective status", "Daily budget (minor)", "Lifetime budget (minor)", "Currency", "Spend", "Impressions", "Reach", "Clicks", "CTR %", "CPC", "CPM", "Leads", "CPL", "Conversions", "Start", "End", "Created", "Last synced"];
  const lines = rows.map((r) =>
    [r.name, r.metaCampaignId, r.companyName, r.actId, r.objective, r.status, r.effectiveStatus, r.dailyBudget, r.lifetimeBudget, r.currency, r.perf.spend.toFixed(2), r.perf.impressions, r.perf.reach, r.perf.clicks, r.ctr?.toFixed(2), r.cpc?.toFixed(2), r.cpm?.toFixed(2), r.perf.leads, r.cpl?.toFixed(2), r.perf.conversions, r.startTime?.toISOString(), r.stopTime?.toISOString(), r.metaCreatedTime?.toISOString(), r.lastSyncedAt?.toISOString()]
      .map(esc)
      .join(","),
  );
  return [header.join(","), ...lines].join("\r\n");
}

/** Consolidated advertising metrics for dashboards (account-level daily snapshots). */
export async function advertisingSummary(ctx: AuthContext, scope: "all" | string[], days = 30) {
  const db = await getDb();
  const acctScope: SQL = scope === "all" ? sql`true` : scope.length ? inArray(metaAdAccounts.companyId, scope) : sql`false`;
  const campScope: SQL = scope === "all" ? sql`true` : scope.length ? inArray(campaigns.companyId, scope) : sql`false`;
  const snapScope: SQL = scope === "all" ? sql`true` : scope.length ? inArray(reportingSnapshots.companyId, scope) : sql`false`;
  const since = sinceDate(days);
  const [accts, camps, totals, trend, adCount] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int`, currencies: sql<string[]>`coalesce(array_agg(distinct ${metaAdAccounts.currency}) filter (where ${metaAdAccounts.currency} is not null), '{}')` })
      .from(metaAdAccounts)
      .where(and(eq(metaAdAccounts.organizationId, ctx.organizationId), acctScope)),
    db
      .select({
        total: sql<number>`count(*) filter (where coalesce(${campaigns.status},'') not in ('DELETED','ARCHIVED'))::int`,
        active: sql<number>`count(*) filter (where ${campaigns.effectiveStatus} = 'ACTIVE')::int`,
        paused: sql<number>`count(*) filter (where ${campaigns.status} = 'PAUSED')::int`,
      })
      .from(campaigns)
      .where(and(eq(campaigns.organizationId, ctx.organizationId), campScope)),
    db
      .select({ spend: sumMetric("spend"), impressions: sumMetric("impressions"), reach: sumMetric("reach"), clicks: sumMetric("clicks"), linkClicks: sumMetric("linkClicks"), leads: sumMetric("leads"), conversions: sumMetric("conversions"), rows: sql<number>`count(*)::int` })
      .from(reportingSnapshots)
      .where(and(eq(reportingSnapshots.organizationId, ctx.organizationId), eq(reportingSnapshots.level, "account"), gte(reportingSnapshots.day, since), snapScope)),
    db
      .select({ day: sql<string>`${reportingSnapshots.day}::text`, spend: sumMetric("spend"), leads: sumMetric("leads"), clicks: sumMetric("clicks") })
      .from(reportingSnapshots)
      .where(and(eq(reportingSnapshots.organizationId, ctx.organizationId), eq(reportingSnapshots.level, "account"), gte(reportingSnapshots.day, since), snapScope))
      .groupBy(reportingSnapshots.day)
      .orderBy(asc(reportingSnapshots.day)),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(ads)
      .where(and(eq(ads.organizationId, ctx.organizationId), scope === "all" ? sql`true` : scope.length ? inArray(ads.companyId, scope) : sql`false`, sql`${ads.publishedBy} is not null`)),
  ]);
  const t = totals[0]!;
  const perf: Perf = { spend: t.spend, impressions: t.impressions, reach: t.reach, clicks: t.clicks, linkClicks: t.linkClicks, leads: t.leads, conversions: t.conversions };
  return {
    adAccounts: accts[0]?.n ?? 0,
    currencies: accts[0]?.currencies ?? [],
    campaigns: camps[0] ?? { total: 0, active: 0, paused: 0 },
    hasInsights: t.rows > 0,
    perf,
    ...ratios(perf),
    trend,
    publishedAds: adCount[0]?.n ?? 0,
  };
}
