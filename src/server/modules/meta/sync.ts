import "server-only";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { env } from "@/server/config/env";
import { AppError } from "@/server/http/errors";
import { getDb } from "@/server/db/client";
import { adSets, ads, aiGenerationJobs, campaigns, insightBreakdowns, metaAdAccounts, metaConnections, reportingSnapshots, type InsightMetrics } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { recordAudit } from "@/server/modules/audit/service";
import { authorizeAdAccount } from "./assets";
import { clientForAdAccount, toAppError } from "./connections";
import { minor, type MetaClient } from "./client";

const CAMPAIGN_FIELDS =
  "id,name,objective,status,effective_status,buying_type,daily_budget,lifetime_budget,special_ad_categories,start_time,stop_time,created_time,updated_time,bid_strategy";
const ADSET_FIELDS =
  "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,optimization_goal,billing_event,bid_strategy,bid_amount,targeting,promoted_object,start_time,end_time";
const AD_FIELDS = "id,name,adset_id,status,effective_status,creative{id},created_time,updated_time";
const INSIGHT_FIELDS = "spend,impressions,reach,clicks,inline_link_clicks,actions,action_values,date_start";

const ts = (v: unknown) => (typeof v === "string" && v ? new Date(v) : null);

type Action = { action_type: string; value: string };
const sumActions = (actions: Action[] | undefined, types: string[]) => {
  if (!actions) return 0;
  // Meta reports overlapping lead action types; take the max of the aggregate types to avoid double counting.
  return Math.max(0, ...actions.filter((a) => types.includes(a.action_type)).map((a) => Number(a.value) || 0));
};

/** Convert a Meta insights row into our metric shape (spend in account currency major units). */
export function toMetrics(row: Record<string, unknown>): InsightMetrics {
  const actions = row.actions as Action[] | undefined;
  return {
    spend: Number(row.spend ?? 0) || 0,
    impressions: Number(row.impressions ?? 0) || 0,
    reach: Number(row.reach ?? 0) || 0,
    clicks: Number(row.clicks ?? 0) || 0,
    linkClicks: Number(row.inline_link_clicks ?? 0) || 0,
    leads: sumActions(actions, ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"]),
    conversions: sumActions(actions, ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"]),
    videoViews: sumActions(actions, ["video_view"]),
    engagement: sumActions(actions, ["post_engagement"]),
    conversionValue: sumActions(row.action_values as Action[] | undefined, ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"]),
  };
}

async function fetchInsights(client: MetaClient, actId: string, level: "account" | "campaign" | "ad" | "placement", days: number) {
  const until = new Date();
  const since = new Date(until.getTime() - (days - 1) * 86400_000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const prefix = level === "campaign" || level === "placement" ? "campaign_id," : level === "ad" ? "ad_id,adset_id,campaign_id," : "";
  return client.paginate<Record<string, unknown>>(`${actId}/insights`, {
    level: level === "placement" ? "campaign" : level,
    fields: `${prefix}${INSIGHT_FIELDS}`,
    ...(level === "placement" ? { breakdowns: "publisher_platform,platform_position" } : {}),
    time_range: { since: fmt(since), until: fmt(until) },
    time_increment: 1,
  });
}

/**
 * Pull campaigns, ad sets, ads and the last `days` of daily insights (account, campaign, ad and
 * campaign×placement) for one ad account into the mirror. Called by users (authorized) or by the
 * scheduled background sync (ctx = null).
 */
export async function syncAdAccount(ctx: AuthContext, adAccountId: string, opts: { days?: number } = {}) {
  const acct = await authorizeAdAccount(ctx, "campaigns.view", adAccountId);
  return syncAccountData(ctx, acct, opts);
}

type Acct = typeof metaAdAccounts.$inferSelect;

export async function syncAccountData(ctx: AuthContext | null, acct: Acct, opts: { days?: number; scheduled?: boolean } = {}) {
  const { client, connection } = await clientForAdAccount(acct.organizationId, acct.id);
  const days = Math.min(90, Math.max(1, opts.days ?? 30));
  const db = await getDb();
  const org = acct.organizationId;
  const companyId = acct.companyId;
  let data;
  try {
    const [c, s, a, ci, ai, adi, pi] = await Promise.all([
      client.paginate<Record<string, unknown>>(`${acct.actId}/campaigns`, { fields: CAMPAIGN_FIELDS }),
      client.paginate<Record<string, unknown>>(`${acct.actId}/adsets`, { fields: ADSET_FIELDS }),
      client.paginate<Record<string, unknown>>(`${acct.actId}/ads`, { fields: AD_FIELDS }),
      fetchInsights(client, acct.actId, "campaign", days),
      fetchInsights(client, acct.actId, "account", days),
      fetchInsights(client, acct.actId, "ad", days),
      fetchInsights(client, acct.actId, "placement", days),
    ]);
    data = { campaigns: c, adsets: s, ads: a, campaignInsights: ci, accountInsights: ai, adInsights: adi, placementInsights: pi };
  } catch (e) {
    await db.update(metaAdAccounts).set({ lastError: e instanceof Error ? e.message : "sync failed" }).where(eq(metaAdAccounts.id, acct.id));
    return toAppError(e, connection.id);
  }
  const now = new Date();
  await db.transaction(async (tx) => {
    const campaignIdMap = new Map<string, string>();
    for (const c of data.campaigns.items) {
      const v = {
        organizationId: org,
        companyId,
        adAccountId: acct.id,
        metaCampaignId: String(c.id),
        name: String(c.name ?? c.id),
        objective: (c.objective as string) ?? null,
        status: (c.status as string) ?? null,
        effectiveStatus: (c.effective_status as string) ?? null,
        buyingType: (c.buying_type as string) ?? null,
        dailyBudget: minor(c.daily_budget),
        lifetimeBudget: minor(c.lifetime_budget),
        specialAdCategories: (c.special_ad_categories as string[]) ?? [],
        startTime: ts(c.start_time),
        stopTime: ts(c.stop_time),
        metaCreatedTime: ts(c.created_time),
        metaUpdatedTime: ts(c.updated_time),
        raw: c,
        lastSyncedAt: now,
      };
      const { organizationId: _o, metaCampaignId: _m, ...update } = v;
      const [row] = await tx
        .insert(campaigns)
        .values(v)
        .onConflictDoUpdate({ target: [campaigns.organizationId, campaigns.metaCampaignId], set: update })
        .returning({ id: campaigns.id });
      campaignIdMap.set(v.metaCampaignId, row!.id);
    }
    const adSetIdMap = new Map<string, string>();
    for (const s of data.adsets.items) {
      const v = {
        organizationId: org,
        companyId,
        adAccountId: acct.id,
        campaignId: campaignIdMap.get(String(s.campaign_id)) ?? null,
        metaCampaignId: String(s.campaign_id),
        metaAdSetId: String(s.id),
        name: String(s.name ?? s.id),
        status: (s.status as string) ?? null,
        effectiveStatus: (s.effective_status as string) ?? null,
        dailyBudget: minor(s.daily_budget),
        lifetimeBudget: minor(s.lifetime_budget),
        optimizationGoal: (s.optimization_goal as string) ?? null,
        billingEvent: (s.billing_event as string) ?? null,
        bidStrategy: (s.bid_strategy as string) ?? null,
        bidAmount: minor(s.bid_amount),
        targeting: (s.targeting as Record<string, unknown>) ?? null,
        promotedObject: (s.promoted_object as Record<string, unknown>) ?? null,
        startTime: ts(s.start_time),
        endTime: ts(s.end_time),
        raw: s,
        lastSyncedAt: now,
      };
      const { organizationId: _o, metaAdSetId: _m, ...update } = v;
      const [row] = await tx.insert(adSets).values(v).onConflictDoUpdate({ target: [adSets.organizationId, adSets.metaAdSetId], set: update }).returning({ id: adSets.id });
      adSetIdMap.set(v.metaAdSetId, row!.id);
    }
    for (const a of data.ads.items) {
      const v = {
        organizationId: org,
        companyId,
        adAccountId: acct.id,
        adSetId: adSetIdMap.get(String(a.adset_id)) ?? null,
        metaAdSetId: String(a.adset_id),
        metaAdId: String(a.id),
        metaCreativeId: (a.creative as { id?: string } | undefined)?.id ?? null,
        name: String(a.name ?? a.id),
        status: (a.status as string) ?? null,
        effectiveStatus: (a.effective_status as string) ?? null,
        raw: a,
        lastSyncedAt: now,
      };
      const { organizationId: _o, metaAdId: _m, ...update } = v;
      await tx.insert(ads).values(v).onConflictDoUpdate({ target: [ads.organizationId, ads.metaAdId], set: update });
    }
    const snap = async (level: "account" | "campaign" | "ad", entity: string, row: Record<string, unknown>) => {
      const day = String(row.date_start);
      const metrics = toMetrics(row);
      await tx
        .insert(reportingSnapshots)
        .values({ organizationId: org, companyId, adAccountId: acct.id, level, entityMetaId: entity, day, metrics, fetchedAt: now })
        .onConflictDoUpdate({
          target: [reportingSnapshots.organizationId, reportingSnapshots.level, reportingSnapshots.entityMetaId, reportingSnapshots.day],
          set: { metrics, fetchedAt: now, companyId },
        });
    };
    for (const r of data.accountInsights.items) await snap("account", acct.actId, r);
    for (const r of data.campaignInsights.items) await snap("campaign", String(r.campaign_id), r);
    for (const r of data.adInsights.items) await snap("ad", String(r.ad_id), r);
    for (const r of data.placementInsights.items) {
      const metrics = toMetrics(r);
      const v = { organizationId: org, companyId, adAccountId: acct.id, campaignMetaId: String(r.campaign_id), day: String(r.date_start), platform: String(r.publisher_platform ?? "unknown"), position: String(r.platform_position ?? "unknown"), metrics, fetchedAt: now };
      await tx
        .insert(insightBreakdowns)
        .values(v)
        .onConflictDoUpdate({ target: [insightBreakdowns.organizationId, insightBreakdowns.campaignMetaId, insightBreakdowns.day, insightBreakdowns.platform, insightBreakdowns.position], set: { metrics, fetchedAt: now, companyId } });
    }
    await tx.update(metaAdAccounts).set({ lastSyncedAt: now, lastError: null }).where(and(eq(metaAdAccounts.id, acct.id)));
  });
  const truncated = [data.campaigns, data.adsets, data.ads, data.campaignInsights, data.adInsights, data.placementInsights].some((x) => x.truncated);
  const summary = {
    campaigns: data.campaigns.items.length,
    adSets: data.adsets.items.length,
    ads: data.ads.items.length,
    insightRows: data.accountInsights.items.length + data.campaignInsights.items.length + data.adInsights.items.length,
    placementRows: data.placementInsights.items.length,
    truncated,
    ...(opts.scheduled ? { scheduled: true } : {}),
  };
  await recordAudit(ctx, { organizationId: org, action: "meta.sync", entityType: "ad_account", entityId: acct.id, companyId, newValue: summary });
  return summary;
}

// ── Scheduled sync (background worker) ───────────────────────────────────────

const autoSyncInput = z.object({ adAccountId: z.uuid() });
type Job = typeof aiGenerationJobs.$inferSelect;

/** Enqueue a sync for every ad account whose data is older than META_AUTO_SYNC_HOURS (0 = disabled). */
export async function scheduleMetaSyncs(now = new Date()) {
  const hours = env().META_AUTO_SYNC_HOURS;
  if (!hours) return 0;
  const db = await getDb();
  const cutoff = new Date(now.getTime() - hours * 3600_000);
  const due = await db
    .select({ id: metaAdAccounts.id, organizationId: metaAdAccounts.organizationId, companyId: metaAdAccounts.companyId })
    .from(metaAdAccounts)
    .innerJoin(metaConnections, eq(metaConnections.id, metaAdAccounts.connectionId))
    .where(and(eq(metaConnections.status, "active"), or(isNull(metaAdAccounts.lastSyncedAt), lt(metaAdAccounts.lastSyncedAt, cutoff))));
  const bucket = Math.floor(now.getTime() / (hours * 3600_000));
  let n = 0;
  for (const a of due) {
    const rows = await db
      .insert(aiGenerationJobs)
      .values({ organizationId: a.organizationId, companyId: a.companyId, createdBy: null, jobType: "meta.sync_account", status: "queued", input: { adAccountId: a.id }, idempotencyKey: `meta.sync:${a.id}:${bucket}`, maxAttempts: 2 })
      .onConflictDoNothing()
      .returning({ id: aiGenerationJobs.id });
    n += rows.length;
  }
  return n;
}

async function runScheduledSync(job: Job) {
  const { adAccountId } = autoSyncInput.parse(job.input);
  const db = await getDb();
  const [acct] = await db.select().from(metaAdAccounts).where(and(eq(metaAdAccounts.id, adAccountId), eq(metaAdAccounts.organizationId, job.organizationId)));
  if (!acct) throw new AppError("not_found", "Ad account no longer exists.");
  const summary = await syncAccountData(null, acct, { scheduled: true });
  return summary as unknown as Record<string, unknown>;
}

export const META_JOB_HANDLERS = {
  "meta.sync_account": { label: "Meta sync", notify: false, runSystem: runScheduledSync },
};