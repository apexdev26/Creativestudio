import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { adCreatives, adSets, ads, campaigns, facebookPages, instagramAccounts } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { getAccess, can } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { AppError, badRequest, forbidden, notFound } from "@/server/http/errors";
import { readImageUpload } from "@/server/modules/storage";
import {
  createAdSchema,
  createAdSetSchema,
  createCampaignSchema,
  formatMinor,
  metaActionSchema,
  PREVIEW_FORMATS,
  type MetaActionInput,
} from "@/lib/validation/meta";
import { authorizeAdAccount } from "./assets";
import { clientForAdAccount, toAppError } from "./connections";
import { consumeConfirmation, issueConfirmation } from "./confirmations";
import { minor } from "./client";
import { syncAdAccount } from "./sync";

/**
 * Publishing safety (requirements §5.6): everything is CREATED PAUSED. Turning delivery on and changing
 * budgets are separate actions that require a server-issued confirmation bound to the exact change.
 */
const CREATE_STATUS = "PAUSED" as const;
const AD_IMAGE_MAX_BYTES = 30 * 1024 * 1024;

const SPEND_WARNING =
  "Activating delivery or changing budgets can start or increase advertising spend charged to this ad account by Meta. Spend is billed by Meta and cannot be reversed from this platform.";

async function requireBudgetPermission(ctx: AuthContext, companyId: string | null) {
  const p = await getAccess(ctx);
  if (!(companyId ? can(p, "budgets.manage", companyId) : can(p, "budgets.manage"))) throw forbidden("You need the 'Manage budgets' permission to set budgets.");
}

// ── Create campaign ──────────────────────────────────────────────────────────

export async function createCampaign(ctx: AuthContext, raw: unknown) {
  const data = createCampaignSchema.parse(raw);
  const acct = await authorizeAdAccount(ctx, "campaigns.create", data.adAccountId);
  if (data.dailyBudget || data.lifetimeBudget) await requireBudgetPermission(ctx, acct.companyId);
  const { client, connection } = await clientForAdAccount(ctx.organizationId, acct.id);
  const params = {
    name: data.name,
    objective: data.objective,
    status: CREATE_STATUS,
    special_ad_categories: data.specialAdCategories,
    ...(data.budgetMode === "campaign"
      ? { daily_budget: data.dailyBudget, lifetime_budget: data.lifetimeBudget, stop_time: data.stopTime, bid_strategy: data.bidStrategy ?? "LOWEST_COST_WITHOUT_CAP" }
      : // Required since v24 when budgets live on ad sets.
        { is_adset_budget_sharing_enabled: data.adsetBudgetSharing }),
  };
  let created: { id: string };
  try {
    created = await client.post<{ id: string }>(`${acct.actId}/campaigns`, params);
  } catch (e) {
    await recordAudit(ctx, { action: "meta.campaign_create", entityType: "campaign", companyId: acct.companyId, newValue: params, status: "failure" });
    return toAppError(e, connection.id);
  }
  const db = await getDb();
  const [row] = await db
    .insert(campaigns)
    .values({
      organizationId: ctx.organizationId,
      companyId: acct.companyId,
      adAccountId: acct.id,
      metaCampaignId: created.id,
      name: data.name,
      objective: data.objective,
      status: CREATE_STATUS,
      effectiveStatus: CREATE_STATUS,
      dailyBudget: data.budgetMode === "campaign" ? (data.dailyBudget ?? null) : null,
      lifetimeBudget: data.budgetMode === "campaign" ? (data.lifetimeBudget ?? null) : null,
      specialAdCategories: data.specialAdCategories,
      stopTime: data.stopTime ? new Date(data.stopTime) : null,
      createdBy: ctx.userId,
      lastSyncedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  await recordAudit(ctx, { action: "meta.campaign_create", entityType: "campaign", entityId: row?.id ?? created.id, companyId: acct.companyId, newValue: { ...params, metaId: created.id } });
  return row ?? { metaCampaignId: created.id };
}

// ── Create ad set ────────────────────────────────────────────────────────────

async function loadLocal<T extends typeof campaigns | typeof adSets | typeof ads>(table: T, ctx: AuthContext, id: string, what: string) {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(table as typeof campaigns)
    .where(and(eq((table as typeof campaigns).id, id), eq((table as typeof campaigns).organizationId, ctx.organizationId)));
  if (!row) throw notFound(what);
  return row as unknown as T["$inferSelect"];
}

export function buildTargeting(t: ReturnType<typeof createAdSetSchema.parse>["targeting"], special: string[]) {
  if (special.length && (t.genders.length || t.ageMin !== 18 || t.ageMax !== 65)) {
    throw badRequest("Campaigns in a Special Ad Category can't target by age or gender (Meta policy). Use 18–65 and all genders.");
  }
  const targeting: Record<string, unknown> = {
    geo_locations: { countries: t.countries },
    age_min: t.ageMin,
    age_max: t.ageMax,
    targeting_automation: { advantage_audience: t.advantageAudience ? 1 : 0 },
  };
  if (t.genders.length) targeting.genders = t.genders;
  if (t.interestIds.length) targeting.flexible_spec = [{ interests: t.interestIds.map((id) => ({ id })) }];
  if (t.placements !== "automatic") {
    targeting.publisher_platforms = t.placements.publisherPlatforms;
    if (t.placements.facebookPositions.length) targeting.facebook_positions = t.placements.facebookPositions;
    if (t.placements.instagramPositions.length) targeting.instagram_positions = t.placements.instagramPositions;
  }
  return targeting;
}

export async function createAdSet(ctx: AuthContext, raw: unknown) {
  const data = createAdSetSchema.parse(raw);
  const camp = await loadLocal(campaigns, ctx, data.campaignId, "Campaign");
  const acct = await authorizeAdAccount(ctx, "campaigns.create", camp.adAccountId);
  const campaignHasBudget = !!(camp.dailyBudget || camp.lifetimeBudget);
  if (campaignHasBudget && (data.dailyBudget || data.lifetimeBudget)) throw badRequest("This campaign uses a campaign budget; don't set an ad set budget.");
  if (!campaignHasBudget && !data.dailyBudget && !data.lifetimeBudget) throw badRequest("This campaign has no campaign budget, so the ad set needs a daily or lifetime budget.");
  if (data.dailyBudget || data.lifetimeBudget) await requireBudgetPermission(ctx, acct.companyId);
  const db = await getDb();
  let promoted: Record<string, unknown> | undefined;
  if (data.pageId) {
    const [page] = await db.select().from(facebookPages).where(and(eq(facebookPages.id, data.pageId), eq(facebookPages.organizationId, ctx.organizationId)));
    if (!page) throw notFound("Facebook Page");
    promoted = { page_id: page.pageId };
  }
  if (data.pixelId) promoted = { ...promoted, pixel_id: data.pixelId, custom_event_type: data.customEventType };
  if (data.optimizationGoal === "LEAD_GENERATION" && !promoted?.page_id) throw badRequest("Lead generation ad sets need a Facebook Page.");

  const params = {
    name: data.name,
    campaign_id: camp.metaCampaignId,
    status: CREATE_STATUS,
    daily_budget: data.dailyBudget,
    lifetime_budget: data.lifetimeBudget,
    optimization_goal: data.optimizationGoal,
    billing_event: data.billingEvent,
    bid_strategy: data.bidStrategy,
    bid_amount: data.bidAmount,
    start_time: data.startTime,
    end_time: data.endTime,
    destination_type: data.destinationType,
    promoted_object: promoted,
    targeting: buildTargeting(data.targeting, camp.specialAdCategories),
  };
  const { client, connection } = await clientForAdAccount(ctx.organizationId, acct.id);
  let created: { id: string };
  try {
    created = await client.post<{ id: string }>(`${acct.actId}/adsets`, params);
  } catch (e) {
    await recordAudit(ctx, { action: "meta.adset_create", entityType: "adset", companyId: acct.companyId, newValue: params, status: "failure" });
    return toAppError(e, connection.id);
  }
  const [row] = await db
    .insert(adSets)
    .values({
      organizationId: ctx.organizationId,
      companyId: acct.companyId,
      adAccountId: acct.id,
      campaignId: camp.id,
      metaCampaignId: camp.metaCampaignId,
      metaAdSetId: created.id,
      name: data.name,
      status: CREATE_STATUS,
      effectiveStatus: CREATE_STATUS,
      dailyBudget: data.dailyBudget ?? null,
      lifetimeBudget: data.lifetimeBudget ?? null,
      optimizationGoal: data.optimizationGoal,
      billingEvent: data.billingEvent,
      bidStrategy: data.bidStrategy ?? null,
      bidAmount: data.bidAmount ?? null,
      targeting: params.targeting,
      promotedObject: promoted ?? null,
      startTime: data.startTime ? new Date(data.startTime) : null,
      endTime: data.endTime ? new Date(data.endTime) : null,
      lastSyncedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  await recordAudit(ctx, { action: "meta.adset_create", entityType: "adset", entityId: row?.id ?? created.id, companyId: acct.companyId, newValue: { ...params, metaId: created.id } });
  return row ?? { metaAdSetId: created.id };
}

// ── Create ad (creative + ad, PAUSED) ────────────────────────────────────────

export async function createAd(ctx: AuthContext, raw: unknown, image: File | null = null) {
  const data = createAdSchema.parse(raw);
  const adset = await loadLocal(adSets, ctx, data.adSetId, "Ad set");
  const acct = await authorizeAdAccount(ctx, "campaigns.create", adset.adAccountId);
  const db = await getDb();
  const [page] = await db.select().from(facebookPages).where(and(eq(facebookPages.id, data.pageId), eq(facebookPages.organizationId, ctx.organizationId)));
  if (!page) throw notFound("Facebook Page");
  if (acct.companyId && page.companyId && page.companyId !== acct.companyId) throw badRequest("That Facebook Page belongs to a different company than this ad account.");
  let igUserId: string | undefined;
  if (data.instagramAccountId) {
    const [ig] = await db.select().from(instagramAccounts).where(and(eq(instagramAccounts.id, data.instagramAccountId), eq(instagramAccounts.organizationId, ctx.organizationId)));
    if (!ig) throw notFound("Instagram account");
    if (acct.companyId && ig.companyId && ig.companyId !== acct.companyId) throw badRequest("That Instagram account belongs to a different company.");
    igUserId = ig.igUserId;
  }
  if (!image && !data.imageUrl) throw badRequest("Upload an image or provide an image URL.");

  const { client, connection } = await clientForAdAccount(ctx.organizationId, acct.id);
  try {
    let imageHash: string | undefined;
    if (image) {
      const { buf } = await readImageUpload(image, AD_IMAGE_MAX_BYTES);
      const up = await client.post<{ images: Record<string, { hash: string }> }>(`${acct.actId}/adimages`, { bytes: buf.toString("base64") });
      imageHash = Object.values(up.images ?? {})[0]?.hash;
      if (!imageHash) throw new AppError("upstream_error", "Meta did not return an image hash for the upload.");
    }
    const objectStorySpec = {
      page_id: page.pageId,
      ...(igUserId ? { instagram_user_id: igUserId } : {}),
      link_data: {
        link: data.link,
        message: data.primaryText,
        name: data.headline,
        ...(data.description ? { description: data.description } : {}),
        ...(imageHash ? { image_hash: imageHash } : { picture: data.imageUrl }),
        call_to_action: { type: data.cta, value: { link: data.link } },
      },
    };
    const creative = await client.post<{ id: string }>(`${acct.actId}/adcreatives`, {
      name: `${data.name} — creative`,
      object_story_spec: objectStorySpec,
      url_tags: data.urlTags,
    });
    const ad = await client.post<{ id: string }>(`${acct.actId}/ads`, {
      name: data.name,
      adset_id: adset.metaAdSetId,
      creative: { creative_id: creative.id },
      status: CREATE_STATUS,
    });
    await db
      .insert(adCreatives)
      .values({ organizationId: ctx.organizationId, companyId: acct.companyId, adAccountId: acct.id, metaCreativeId: creative.id, name: `${data.name} — creative`, format: "single_image", objectStorySpec })
      .onConflictDoNothing();
    const [row] = await db
      .insert(ads)
      .values({
        organizationId: ctx.organizationId,
        companyId: acct.companyId,
        adAccountId: acct.id,
        adSetId: adset.id,
        metaAdSetId: adset.metaAdSetId,
        metaAdId: ad.id,
        metaCreativeId: creative.id,
        name: data.name,
        status: CREATE_STATUS,
        effectiveStatus: CREATE_STATUS,
        publishedBy: ctx.userId,
        publishedAt: new Date(),
        lastSyncedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning();
    await recordAudit(ctx, {
      action: "meta.ad_publish_paused",
      entityType: "ad",
      entityId: row?.id ?? ad.id,
      companyId: acct.companyId,
      newValue: { metaAdId: ad.id, metaCreativeId: creative.id, status: CREATE_STATUS, link: data.link, urlTags: data.urlTags },
    });
    return row ?? { metaAdId: ad.id };
  } catch (e) {
    if (e instanceof AppError) throw e;
    await recordAudit(ctx, { action: "meta.ad_publish_paused", entityType: "ad", companyId: acct.companyId, newValue: { name: data.name }, status: "failure" });
    return toAppError(e, connection.id);
  }
}

// ── Actions on existing objects ──────────────────────────────────────────────

const TABLES = { campaign: campaigns, adset: adSets, ad: ads } as const;
const metaIdOf = (level: keyof typeof TABLES, row: Record<string, unknown>) =>
  String(level === "campaign" ? row.metaCampaignId : level === "adset" ? row.metaAdSetId : row.metaAdId);

/**
 * Dispatcher for edits. Spend-affecting actions (activate, budget change) return
 * `{status:"confirmation_required", confirmationToken, summary}` first; the client must resend the identical
 * action with that token after the user explicitly confirms.
 */
/** Current budget of a campaign as Meta reports it right now (minor units), not the local mirror. */
export async function fetchLiveCampaignBudget(ctx: AuthContext, campaignId: string) {
  const row = await loadLocal(campaigns, ctx, campaignId, "campaign");
  await authorizeAdAccount(ctx, "campaigns.view", row.adAccountId);
  const { client } = await clientForAdAccount(ctx.organizationId, row.adAccountId);
  const live = await client.get<{ daily_budget?: string | number; lifetime_budget?: string | number }>(row.metaCampaignId, { fields: "daily_budget,lifetime_budget" });
  const n = (v: unknown) => (v === undefined || v === null || v === "" ? null : Number(v));
  return { dailyBudget: n(live.daily_budget), lifetimeBudget: n(live.lifetime_budget) };
}

export async function runMetaAction(ctx: AuthContext, raw: unknown) {
  const input = metaActionSchema.parse(raw);
  const table = TABLES[input.level];
  const row = (await loadLocal(table, ctx, input.id, input.level)) as unknown as Record<string, unknown> & { adAccountId: string; name: string; dailyBudget?: number | null; lifetimeBudget?: number | null; status: string | null };
  const permission =
    input.action === "set_status" ? (input.status === "ACTIVE" ? "campaigns.publish" : "campaigns.edit") : input.action === "update_budget" ? "budgets.manage" : input.action === "duplicate" ? "campaigns.create" : "campaigns.edit";
  const acct = await authorizeAdAccount(ctx, permission, row.adAccountId);
  const metaId = metaIdOf(input.level, row);

  const needsConfirmation = (input.action === "set_status" && input.status === "ACTIVE") || input.action === "update_budget";
  const { confirmationToken, ...payload } = input as MetaActionInput & { confirmationToken?: string };
  if (needsConfirmation) {
    if (!confirmationToken) {
      const change =
        input.action === "set_status"
          ? `Turn ON delivery for ${input.level} "${row.name}"`
          : `Change ${input.level} "${row.name}" budget from ${formatMinor(row.dailyBudget ?? row.lifetimeBudget ?? null, acct.currency)} to ${formatMinor(input.dailyBudget ?? input.lifetimeBudget ?? null, acct.currency)} (${input.dailyBudget ? "daily" : "lifetime"})`;
      const summary = { change, adAccount: `${acct.name} (${acct.actId})`, currency: acct.currency, warning: SPEND_WARNING };
      const issued = await issueConfirmation(ctx, input.action, payload, summary);
      return { status: "confirmation_required" as const, ...issued, summary };
    }
    await consumeConfirmation(ctx, confirmationToken, input.action, payload);
  }

  const { client, connection } = await clientForAdAccount(ctx.organizationId, acct.id);
  const db = await getDb();
  try {
    if (input.action === "duplicate") {
      const res = await client.post<Record<string, unknown>>(`${metaId}/copies`, {
        status_option: "PAUSED",
        ...(input.level !== "ad" ? { deep_copy: true } : {}),
      });
      await recordAudit(ctx, { action: `meta.${input.level}_duplicate`, entityType: input.level, entityId: input.id, companyId: acct.companyId, newValue: res });
      const synced = await syncAdAccount(ctx, acct.id);
      return { status: "done" as const, result: res, synced };
    }
    const params: Record<string, string | number | undefined> =
      input.action === "set_status"
        ? { status: input.status }
        : input.action === "rename"
          ? { name: input.name }
          : input.dailyBudget
            ? { daily_budget: input.dailyBudget }
            : { lifetime_budget: input.lifetimeBudget };
    if (input.action === "update_budget" && !input.dailyBudget && !input.lifetimeBudget) throw badRequest("Provide a daily or lifetime budget.");
    await client.post(metaId, params);
    const patch: Record<string, unknown> =
      input.action === "set_status"
        ? { status: input.status, ...(input.status === "ACTIVE" ? {} : { effectiveStatus: input.status }) }
        : input.action === "rename"
          ? { name: input.name }
          : { dailyBudget: minor(input.dailyBudget) ?? null, lifetimeBudget: minor(input.lifetimeBudget) ?? null };
    // Refresh the authoritative state from Meta when possible.
    try {
      const fresh = await client.get<Record<string, unknown>>(metaId, { fields: "status,effective_status,name" });
      if (fresh.effective_status) patch.effectiveStatus = fresh.effective_status;
      if (fresh.status) patch.status = fresh.status;
    } catch {
      /* non-fatal */
    }
    await db.update(table as typeof campaigns).set(patch).where(eq((table as typeof campaigns).id, input.id));
    await recordAudit(ctx, {
      action: `meta.${input.level}_${input.action === "set_status" ? (input.status === "ACTIVE" ? "activate" : input.status.toLowerCase()) : input.action}`,
      entityType: input.level,
      entityId: input.id,
      companyId: acct.companyId,
      previousValue: input.action === "update_budget" ? { dailyBudget: row.dailyBudget, lifetimeBudget: row.lifetimeBudget } : input.action === "rename" ? { name: row.name } : { status: row.status },
      newValue: { ...params, metaId },
    });
    return { status: "done" as const };
  } catch (e) {
    if (e instanceof AppError) throw e;
    await recordAudit(ctx, { action: `meta.${input.level}_${input.action}`, entityType: input.level, entityId: input.id, companyId: acct.companyId, newValue: payload, status: "failure" });
    return toAppError(e, connection.id);
  }
}

// ── Previews ─────────────────────────────────────────────────────────────────

/** Returns an iframe URL for Meta's official ad preview. Only https *.facebook.com sources are accepted. */
export async function getAdPreview(ctx: AuthContext, adId: string, format: string) {
  if (!(PREVIEW_FORMATS as readonly string[]).includes(format)) throw badRequest("Unsupported preview format");
  const ad = await loadLocal(ads, ctx, adId, "Ad");
  const acct = await authorizeAdAccount(ctx, "campaigns.view", ad.adAccountId);
  if (!ad.metaCreativeId) throw badRequest("This ad has no creative to preview. Sync the ad account first.");
  const { client, connection } = await clientForAdAccount(ctx.organizationId, acct.id);
  let res: { data?: { body?: string }[] };
  try {
    res = await client.get(`${ad.metaCreativeId}/previews`, { ad_format: format });
  } catch (e) {
    return toAppError(e, connection.id);
  }
  const body = res.data?.[0]?.body ?? "";
  const src = body.match(/src="([^"]+)"/)?.[1]?.replace(/&amp;/g, "&");
  if (!src) throw new AppError("upstream_error", "Meta returned no preview for this placement (it may not be supported for this creative).");
  const url = new URL(src);
  if (url.protocol !== "https:" || !(url.hostname === "facebook.com" || url.hostname.endsWith(".facebook.com"))) {
    throw new AppError("upstream_error", "Unexpected preview source returned by Meta.");
  }
  return { format, src: url.toString() };
}
