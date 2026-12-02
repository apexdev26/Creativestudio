import "server-only";
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import {
  adCreatives,
  adDrafts,
  adSets,
  ads,
  campaigns,
  companies,
  creativeVariations,
  facebookPages,
  instagramAccounts,
  metaAdAccounts,
  metaConnections,
  trackingParameters,
  users,
  type DraftAdContent,
  type DraftProgress,
  type ValidationIssue,
} from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere, authorizeCompany, can, companiesWithPermission, getAccess } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { notify } from "@/server/modules/notifications/service";
import { AppError, badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import { getMediaFile } from "@/server/modules/media/service";
import { loadVariation, versionAssets } from "@/server/modules/creatives/shared";
import { clientForAdAccount, toAppError } from "@/server/modules/meta/connections";
import { canonical, consumeConfirmation, issueConfirmation } from "@/server/modules/meta/confirmations";
import { buildTargeting, createAdSet, createCampaign } from "@/server/modules/meta/operations";
import { emitAutomationEvent } from "@/server/modules/automation/events";
import { CTA_TYPES, PREVIEW_FORMATS, formatMinor } from "@/lib/validation/meta";
import { buildUrlTags, draftPatchSchema, newAdSetSpecSchema, newCampaignSpecSchema, trackingTemplateSchema, URL_TAGS_RE } from "@/lib/validation/publishing";

/**
 * Ad publishing from approved creatives (requirements §5.6, §12):
 *   approved creative → draft (account, Page/IG, campaign, ad set, copy, tracking, placement images)
 *   → validate → Meta preview → explicit confirmation → create on Meta (everything PAUSED) → record IDs.
 * Turning delivery on is a separate, spend-confirmed action (Meta actions endpoint).
 * Publishing stores progress after every Meta call, so a partial failure resumes without duplicates.
 */

type Draft = typeof adDrafts.$inferSelect;
const CREATE_STATUS = "PAUSED" as const;
const SPEND_NOTE = "Everything is created PAUSED: no ad delivers and nothing is spent until someone with the 'Publish' permission activates it and confirms the spend warning.";

// ── Tracking templates ───────────────────────────────────────────────────────

export async function listTrackingTemplates(ctx: AuthContext, companyId?: string) {
  await authorizeAnywhere(ctx, "campaigns.view");
  if (companyId) {
    if (!z.uuid().safeParse(companyId).success) throw badRequest("Invalid company id");
    await authorizeCompany(ctx, "campaigns.view", companyId); // 404 outside the caller's companies
  }
  const db = await getDb();
  const conds: SQL[] = [eq(trackingParameters.organizationId, ctx.organizationId)];
  conds.push(companyId ? or(isNull(trackingParameters.companyId), eq(trackingParameters.companyId, companyId))! : isNull(trackingParameters.companyId));
  return db.select().from(trackingParameters).where(and(...conds)).orderBy(desc(trackingParameters.isDefault), asc(trackingParameters.name));
}

async function authorizeTemplateScope(ctx: AuthContext, companyId: string | null) {
  if (companyId) await authorizeCompany(ctx, "campaigns.create", companyId);
  else if (!(await getAccess(ctx)).orgPermissions.has("campaigns.create")) throw forbidden("Organization-wide templates need the 'Create campaigns' permission org-wide.");
}

export async function saveTrackingTemplate(ctx: AuthContext, raw: unknown, id?: string) {
  const data = trackingTemplateSchema.parse(raw);
  await authorizeTemplateScope(ctx, data.companyId);
  const db = await getDb();
  if (id) {
    const [cur] = await db.select().from(trackingParameters).where(and(eq(trackingParameters.id, id), eq(trackingParameters.organizationId, ctx.organizationId)));
    if (!cur) throw notFound("Tracking template");
    await authorizeTemplateScope(ctx, cur.companyId);
  }
  return db.transaction(async (tx) => {
    if (data.isDefault) {
      await tx
        .update(trackingParameters)
        .set({ isDefault: false })
        .where(and(eq(trackingParameters.organizationId, ctx.organizationId), data.companyId ? eq(trackingParameters.companyId, data.companyId) : isNull(trackingParameters.companyId)));
    }
    const [row] = id
      ? await tx.update(trackingParameters).set(data).where(eq(trackingParameters.id, id)).returning()
      : await tx.insert(trackingParameters).values({ ...data, organizationId: ctx.organizationId, createdBy: ctx.userId }).returning();
    await recordAudit(ctx, { action: id ? "tracking.update" : "tracking.create", entityType: "tracking_template", entityId: row!.id, companyId: data.companyId, newValue: data }, tx);
    return row!;
  });
}

export async function deleteTrackingTemplate(ctx: AuthContext, id: string) {
  const db = await getDb();
  const [cur] = await db.select().from(trackingParameters).where(and(eq(trackingParameters.id, id), eq(trackingParameters.organizationId, ctx.organizationId)));
  if (!cur) throw notFound("Tracking template");
  await authorizeTemplateScope(ctx, cur.companyId);
  await db.delete(trackingParameters).where(eq(trackingParameters.id, id));
  await recordAudit(ctx, { action: "tracking.delete", entityType: "tracking_template", entityId: id, companyId: cur.companyId, previousValue: { name: cur.name } });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function assertPublishable(v: typeof creativeVariations.$inferSelect) {
  if (v.approvalStatus !== "approved" || !v.approvedVersionNo || v.approvedVersionNo !== v.currentVersionNo) {
    throw conflict("Only approved creatives can be published, and the current version must be the approved one.");
  }
}

/** Pick feed (1:1 / 4:5) and vertical (9:16) images from a version's primary assets. */
function pickImages(assets: { mediaId: string; role: string; width: number; height: number }[]) {
  const primary = assets.filter((a) => a.role === "primary");
  const ratio = (a: { width: number; height: number }) => a.width / a.height;
  const feed =
    primary.find((a) => a.width === 1080 && a.height === 1350) ??
    primary.find((a) => a.width === a.height) ??
    primary.find((a) => ratio(a) >= 0.75 && ratio(a) <= 2) ??
    primary[0];
  const story = primary.find((a) => ratio(a) < 0.7);
  return { feedMediaId: feed?.mediaId ?? null, storyMediaId: story && story.mediaId !== feed?.mediaId ? story.mediaId : null };
}

async function loadDraft(ctx: AuthContext, id: string, permission: "campaigns.view" | "campaigns.create" = "campaigns.view") {
  const db = await getDb();
  const [d] = await db.select().from(adDrafts).where(and(eq(adDrafts.id, id), eq(adDrafts.organizationId, ctx.organizationId), isNull(adDrafts.deletedAt)));
  if (!d) throw notFound("Ad draft");
  await authorizeCompany(ctx, permission, d.companyId); // 404 outside the user's companies
  return d;
}

async function defaultUrlTags(organizationId: string, companyId: string) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(trackingParameters)
    .where(and(eq(trackingParameters.organizationId, organizationId), eq(trackingParameters.isDefault, true), or(isNull(trackingParameters.companyId), eq(trackingParameters.companyId, companyId))));
  const t = rows.find((r) => r.companyId === companyId) ?? rows.find((r) => !r.companyId);
  return t ? { urlTags: buildUrlTags(t.params), trackingTemplateId: t.id } : { urlTags: "", trackingTemplateId: null };
}

// ── Ready creatives & drafts ─────────────────────────────────────────────────

/** Approved creatives (current version approved) in companies where the caller can create ads. */
export async function listReadyCreatives(ctx: AuthContext, raw: unknown = {}) {
  const q = z.object({ companyId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(48) }).parse(raw ?? {});
  await authorizeAnywhere(ctx, "campaigns.create");
  const scope = await companiesWithPermission(ctx, "campaigns.create");
  if (scope !== "all" && !scope.length) return [];
  const db = await getDb();
  const cv = creativeVariations;
  const conds: SQL[] = [
    eq(cv.organizationId, ctx.organizationId),
    isNull(cv.deletedAt),
    eq(cv.approvalStatus, "approved"),
    sql`${cv.approvedVersionNo} = ${cv.currentVersionNo}`,
    sql`${cv.creativeType} not in ('ad_copy','headline_only')`,
  ];
  if (scope !== "all") conds.push(inArray(cv.companyId, scope));
  if (q.companyId) conds.push(eq(cv.companyId, q.companyId));
  const rows = await db
    .select({
      v: cv,
      companyName: companies.name,
      publishedAds: sql<number>`(select count(*)::int from ad_creatives ac where ac.creative_variation_id = ${cv.id})`,
      drafts: sql<number>`(select count(*)::int from ad_drafts d where d.creative_variation_id = ${cv.id} and d.deleted_at is null and d.status <> 'published')`,
    })
    .from(cv)
    .innerJoin(companies, eq(companies.id, cv.companyId))
    .where(and(...conds))
    .orderBy(desc(cv.approvedAt))
    .limit(q.limit);
  return Promise.all(
    rows.map(async (r) => {
      const assets = await versionAssets(db, r.v.id, r.v.currentVersionNo);
      return { id: r.v.id, title: r.v.title, headline: r.v.headline, creativeType: r.v.creativeType, companyId: r.v.companyId, companyName: r.companyName, versionNo: r.v.currentVersionNo, approvedAt: r.v.approvedAt, thumbnailMediaId: assets[0]?.mediaId ?? null, sizes: [...new Set(assets.map((a) => a.sizeKey))], publishedAds: r.publishedAds, drafts: r.drafts };
    }),
  );
}

export async function createDraft(ctx: AuthContext, raw: unknown) {
  const { creativeId } = z.object({ creativeId: z.uuid() }).parse(raw);
  const v = await loadVariation(ctx, creativeId);
  await authorizeCompany(ctx, "campaigns.create", v.companyId);
  assertPublishable(v);
  if (v.creativeType === "ad_copy" || v.creativeType === "headline_only") throw badRequest("This creative has no image. Attach an image in the Creative Studio (and get it approved) before creating an ad.");
  const db = await getDb();
  const assets = await versionAssets(db, v.id, v.currentVersionNo);
  if (!assets.length) throw badRequest("This creative version has no images.");
  const images = pickImages(assets);
  const [accounts, pages, igs] = await Promise.all([
    db.select({ id: metaAdAccounts.id }).from(metaAdAccounts).where(and(eq(metaAdAccounts.organizationId, ctx.organizationId), eq(metaAdAccounts.companyId, v.companyId))),
    db.select({ id: facebookPages.id }).from(facebookPages).where(and(eq(facebookPages.organizationId, ctx.organizationId), eq(facebookPages.companyId, v.companyId))),
    db.select({ id: instagramAccounts.id }).from(instagramAccounts).where(and(eq(instagramAccounts.organizationId, ctx.organizationId), eq(instagramAccounts.companyId, v.companyId))),
  ]);
  const tracking = await defaultUrlTags(ctx.organizationId, v.companyId);
  const ad: DraftAdContent = {
    name: v.title.slice(0, 200),
    format: v.creativeType === "carousel" ? "carousel" : "single_image",
    primaryText: v.primaryText,
    headline: v.headline,
    description: v.description,
    cta: (CTA_TYPES as readonly string[]).includes(v.cta) ? v.cta : "LEARN_MORE",
    link: v.destinationUrl ?? "",
    urlTags: tracking.urlTags,
    trackingTemplateId: tracking.trackingTemplateId,
    feedMediaId: images.feedMediaId,
    storyMediaId: images.storyMediaId,
  };
  const [row] = await db
    .insert(adDrafts)
    .values({
      organizationId: ctx.organizationId,
      companyId: v.companyId,
      creativeVariationId: v.id,
      creativeVersionNo: v.currentVersionNo,
      adAccountId: accounts.length === 1 ? accounts[0]!.id : null,
      pageId: pages.length === 1 ? pages[0]!.id : null,
      instagramAccountId: igs.length === 1 ? igs[0]!.id : null,
      ad,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    })
    .returning();
  await recordAudit(ctx, { action: "publish.draft_create", entityType: "ad_draft", entityId: row!.id, companyId: v.companyId, newValue: { creativeId: v.id, versionNo: v.currentVersionNo } });
  return row!;
}

export const draftListQuery = z.object({ status: z.enum(["draft", "publishing", "published", "failed"]).optional(), companyId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

export async function listDrafts(ctx: AuthContext, raw: unknown = {}) {
  const q = draftListQuery.parse(raw ?? {});
  await authorizeAnywhere(ctx, "campaigns.view");
  const scope = await companiesWithPermission(ctx, "campaigns.view");
  if (scope !== "all" && !scope.length) return [];
  const db = await getDb();
  const conds: SQL[] = [eq(adDrafts.organizationId, ctx.organizationId), isNull(adDrafts.deletedAt)];
  if (scope !== "all") conds.push(inArray(adDrafts.companyId, scope));
  if (q.status) conds.push(eq(adDrafts.status, q.status));
  if (q.companyId) conds.push(eq(adDrafts.companyId, q.companyId));
  return db
    .select({
      id: adDrafts.id,
      status: adDrafts.status,
      adName: sql<string>`${adDrafts.ad}->>'name'`,
      companyId: adDrafts.companyId,
      companyName: companies.name,
      creativeId: adDrafts.creativeVariationId,
      creativeTitle: creativeVariations.title,
      versionNo: adDrafts.creativeVersionNo,
      lastError: adDrafts.lastError,
      publishedAt: adDrafts.publishedAt,
      updatedAt: adDrafts.updatedAt,
      adStatus: ads.status,
      adEffectiveStatus: ads.effectiveStatus,
      metaAdId: ads.metaAdId,
      createdByName: users.name,
    })
    .from(adDrafts)
    .innerJoin(companies, eq(companies.id, adDrafts.companyId))
    .innerJoin(creativeVariations, eq(creativeVariations.id, adDrafts.creativeVariationId))
    .leftJoin(ads, eq(ads.id, adDrafts.publishedAdId))
    .leftJoin(users, eq(users.id, adDrafts.createdBy))
    .where(and(...conds))
    .orderBy(desc(adDrafts.updatedAt))
    .limit(q.limit);
}

/** Everything the wizard needs: draft, creative version, selectable assets/objects, templates. */
export async function getDraft(ctx: AuthContext, id: string) {
  const d = await loadDraft(ctx, id);
  const db = await getDb();
  const [[v], assets, accounts, pages, igs, templates] = await Promise.all([
    db.select().from(creativeVariations).where(eq(creativeVariations.id, d.creativeVariationId)),
    versionAssets(db, d.creativeVariationId, d.creativeVersionNo),
    db
      .select({ a: metaAdAccounts, connectionStatus: metaConnections.status })
      .from(metaAdAccounts)
      .innerJoin(metaConnections, eq(metaConnections.id, metaAdAccounts.connectionId))
      .where(and(eq(metaAdAccounts.organizationId, ctx.organizationId), eq(metaAdAccounts.companyId, d.companyId)))
      .orderBy(asc(metaAdAccounts.name)),
    db.select().from(facebookPages).where(and(eq(facebookPages.organizationId, ctx.organizationId), eq(facebookPages.companyId, d.companyId))).orderBy(asc(facebookPages.name)),
    db.select().from(instagramAccounts).where(and(eq(instagramAccounts.organizationId, ctx.organizationId), eq(instagramAccounts.companyId, d.companyId))),
    listTrackingTemplates(ctx, d.companyId),
  ]);
  const camps = d.adAccountId ? await db.select().from(campaigns).where(and(eq(campaigns.adAccountId, d.adAccountId), eq(campaigns.organizationId, ctx.organizationId))).orderBy(desc(campaigns.updatedAt)) : [];
  const sets = d.campaignId ? await db.select().from(adSets).where(and(eq(adSets.campaignId, d.campaignId), eq(adSets.organizationId, ctx.organizationId))).orderBy(desc(adSets.updatedAt)) : [];
  const [published] = d.publishedAdId ? await db.select().from(ads).where(eq(ads.id, d.publishedAdId)) : [];
  const acct = accounts.find((x) => x.a.id === d.adAccountId)?.a;
  const access = await getAccess(ctx);
  return {
    draft: d,
    creative: v
      ? { id: v.id, title: v.title, creativeType: v.creativeType, approvalStatus: v.approvalStatus, currentVersionNo: v.currentVersionNo, approvedVersionNo: v.approvedVersionNo, primaryText: v.primaryText, headline: v.headline, description: v.description, cta: v.cta, destinationUrl: v.destinationUrl, cards: v.cards, compliance: v.compliance }
      : null,
    assets,
    options: {
      adAccounts: accounts.map((x) => ({ id: x.a.id, name: x.a.name, actId: x.a.actId, currency: x.a.currency, accountStatus: x.a.accountStatus, connectionStatus: x.connectionStatus })),
      pages: pages.map((p) => ({ id: p.id, name: p.name, pageId: p.pageId })),
      instagramAccounts: igs.map((i) => ({ id: i.id, username: i.username })),
      campaigns: camps.map((c) => ({ id: c.id, metaCampaignId: c.metaCampaignId, name: c.name, objective: c.objective, status: c.status, effectiveStatus: c.effectiveStatus, dailyBudget: c.dailyBudget, lifetimeBudget: c.lifetimeBudget, specialAdCategories: c.specialAdCategories })),
      adSets: sets.map((s) => ({ id: s.id, metaAdSetId: s.metaAdSetId, name: s.name, status: s.status, effectiveStatus: s.effectiveStatus, dailyBudget: s.dailyBudget, lifetimeBudget: s.lifetimeBudget, optimizationGoal: s.optimizationGoal, targeting: s.targeting })),
      trackingTemplates: templates,
    },
    currency: acct?.currency ?? null,
    published: published ? { id: published.id, metaAdId: published.metaAdId, status: published.status, effectiveStatus: published.effectiveStatus, adSetId: published.adSetId } : null,
    can: {
      edit: can(access, "campaigns.create", d.companyId),
      budgets: can(access, "budgets.manage", d.companyId),
      activate: can(access, "campaigns.publish", d.companyId),
    },
  };
}

// ── Edit ─────────────────────────────────────────────────────────────────────

export async function updateDraft(ctx: AuthContext, id: string, raw: unknown) {
  const patch = draftPatchSchema.parse(raw);
  const d = await loadDraft(ctx, id, "campaigns.create");
  if (d.status === "published" || d.status === "publishing") throw conflict(`This draft is ${d.status} and can't be edited.`);
  const db = await getDb();
  const next: Partial<Draft> = {};

  if (patch.adAccountId !== undefined) {
    if (patch.adAccountId) {
      const [a] = await db.select().from(metaAdAccounts).where(and(eq(metaAdAccounts.id, patch.adAccountId), eq(metaAdAccounts.organizationId, ctx.organizationId)));
      if (!a || a.companyId !== d.companyId) throw badRequest("Choose an ad account linked to this creative's company.");
    }
    if (patch.adAccountId !== d.adAccountId) {
      if (d.progress.campaignId) throw conflict("A campaign was already created on Meta for this draft; the ad account can't change.");
      Object.assign(next, { adAccountId: patch.adAccountId, campaignId: null, adSetId: null });
    }
  }
  const acctId = next.adAccountId !== undefined ? next.adAccountId : d.adAccountId;
  if (patch.pageId !== undefined) {
    if (patch.pageId) {
      const [p] = await db.select().from(facebookPages).where(and(eq(facebookPages.id, patch.pageId), eq(facebookPages.organizationId, ctx.organizationId)));
      if (!p || p.companyId !== d.companyId) throw badRequest("Choose a Facebook Page linked to this company.");
    }
    next.pageId = patch.pageId;
  }
  if (patch.instagramAccountId !== undefined) {
    if (patch.instagramAccountId) {
      const [i] = await db.select().from(instagramAccounts).where(and(eq(instagramAccounts.id, patch.instagramAccountId), eq(instagramAccounts.organizationId, ctx.organizationId)));
      if (!i || i.companyId !== d.companyId) throw badRequest("Choose an Instagram account linked to this company.");
    }
    next.instagramAccountId = patch.instagramAccountId;
  }
  if (patch.campaignMode !== undefined) next.campaignMode = patch.campaignMode;
  if (patch.campaignId !== undefined) {
    if (patch.campaignId) {
      const [c] = await db.select().from(campaigns).where(and(eq(campaigns.id, patch.campaignId), eq(campaigns.organizationId, ctx.organizationId)));
      if (!c || c.adAccountId !== acctId) throw badRequest("That campaign isn't in the selected ad account.");
    }
    if (patch.campaignId !== d.campaignId) next.adSetId = null;
    next.campaignId = patch.campaignId;
  }
  if (patch.newCampaign !== undefined) next.newCampaign = patch.newCampaign;
  if (patch.adSetMode !== undefined) next.adSetMode = patch.adSetMode;
  if (patch.adSetId !== undefined) {
    const campId = next.campaignId !== undefined ? next.campaignId : d.campaignId;
    if (patch.adSetId) {
      const [s] = await db.select().from(adSets).where(and(eq(adSets.id, patch.adSetId), eq(adSets.organizationId, ctx.organizationId)));
      if (!s || s.campaignId !== campId) throw badRequest("That ad set isn't in the selected campaign.");
    }
    next.adSetId = patch.adSetId;
  }
  if (patch.newAdSet !== undefined) next.newAdSet = patch.newAdSet;
  if (patch.ad) {
    const ad = { ...d.ad, ...patch.ad };
    const assets = await versionAssets(db, d.creativeVariationId, d.creativeVersionNo);
    for (const m of [ad.feedMediaId, ad.storyMediaId]) if (m && !assets.some((a) => a.mediaId === m)) throw badRequest("Images must come from the approved creative version.");
    if (patch.ad.trackingTemplateId) {
      const [t] = await db.select().from(trackingParameters).where(and(eq(trackingParameters.id, patch.ad.trackingTemplateId), eq(trackingParameters.organizationId, ctx.organizationId)));
      if (!t || (t.companyId && t.companyId !== d.companyId)) throw badRequest("Unknown tracking template.");
      if (patch.ad.urlTags === undefined) ad.urlTags = buildUrlTags(t.params);
    }
    next.ad = ad;
  }
  const [row] = await db
    .update(adDrafts)
    .set({ ...next, validation: null, updatedBy: ctx.userId, ...(d.status === "failed" ? { status: "draft" as const } : {}) })
    // Conditional: never modify a draft that started publishing after we loaded it.
    .where(and(eq(adDrafts.id, id), inArray(adDrafts.status, ["draft", "failed"])))
    .returning();
  if (!row) throw conflict("This draft is being published and can't be edited right now.");
  await recordAudit(ctx, { action: "publish.draft_update", entityType: "ad_draft", entityId: id, companyId: d.companyId, newValue: Object.keys(next) });
  return row!;
}

export async function deleteDraft(ctx: AuthContext, id: string) {
  const d = await loadDraft(ctx, id, "campaigns.create");
  if (d.status === "published" || d.status === "publishing") throw conflict("Published drafts are kept as the publishing record.");
  const db = await getDb();
  await db.update(adDrafts).set({ deletedAt: new Date() }).where(eq(adDrafts.id, id));
  await recordAudit(ctx, { action: "publish.draft_delete", entityType: "ad_draft", entityId: id, companyId: d.companyId });
}

// ── Validation ───────────────────────────────────────────────────────────────

function hostOf(u: string | null | undefined) {
  try {
    return u ? new URL(u).hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
}

/** Every check that must pass before Meta is called (errors) plus advisory warnings. */
async function computeIssues(ctx: AuthContext, d: Draft) {
  const issues: ValidationIssue[] = [];
  const err = (field: string, message: string) => issues.push({ level: "error", field, message });
  const warn = (field: string, message: string) => issues.push({ level: "warning", field, message });
  const info = (field: string, message: string) => issues.push({ level: "info", field, message });
  const db = await getDb();
  const access = await getAccess(ctx);

  // Creative must still be approved at exactly this version.
  const [v] = await db.select().from(creativeVariations).where(eq(creativeVariations.id, d.creativeVariationId));
  if (!v || v.deletedAt) err("creative", "The creative was deleted.");
  else if (v.approvalStatus !== "approved" || v.approvedVersionNo !== d.creativeVersionNo || v.currentVersionNo !== d.creativeVersionNo) {
    err("creative", `The creative changed or lost its approval since this draft was created (draft uses v${d.creativeVersionNo}; creative is v${v.currentVersionNo}, ${v.approvalStatus}). Create a new draft from the approved version.`);
  }
  if (!can(access, "campaigns.create", d.companyId)) err("permissions", "You need the 'Create campaigns' permission for this company.");

  // Account, connection, identity.
  const [acctRow] = d.adAccountId
    ? await db.select({ a: metaAdAccounts, conn: metaConnections.status }).from(metaAdAccounts).innerJoin(metaConnections, eq(metaConnections.id, metaAdAccounts.connectionId)).where(eq(metaAdAccounts.id, d.adAccountId))
    : [];
  const acct = acctRow?.a;
  if (!acct) err("adAccountId", "Choose an ad account.");
  else {
    if (acct.companyId !== d.companyId) err("adAccountId", "The ad account isn't linked to this creative's company.");
    if (acctRow!.conn !== "active") err("adAccountId", "The Meta connection for this ad account needs to be reconnected (Meta Integrations).");
    if (acct.accountStatus !== null && acct.accountStatus !== 1) err("adAccountId", `Meta reports this ad account as not active (status ${acct.accountStatus}). Resolve it in Meta Business Settings.`);
  }
  const [page] = d.pageId ? await db.select().from(facebookPages).where(eq(facebookPages.id, d.pageId)) : [];
  if (!page) err("pageId", "Choose the Facebook Page the ad runs from.");
  else if (page.companyId !== d.companyId) err("pageId", "The Page isn't linked to this company.");
  if (!d.instagramAccountId) info("instagramAccountId", "No Instagram account selected — Instagram placements will use the Facebook Page identity.");

  // Campaign.
  let special: string[] = [];
  let campaignHasBudget = false;
  let objective: string | null = null;
  if (d.campaignMode === "existing") {
    const [c] = d.campaignId ? await db.select().from(campaigns).where(eq(campaigns.id, d.campaignId)) : [];
    if (!c) err("campaignId", "Choose a campaign or create a new one.");
    else {
      if (c.adAccountId !== d.adAccountId) err("campaignId", "The campaign isn't in the selected ad account.");
      special = c.specialAdCategories;
      campaignHasBudget = Boolean(c.dailyBudget || c.lifetimeBudget);
      objective = c.objective;
      if (c.effectiveStatus === "ACTIVE" || c.status === "ACTIVE") warn("campaignId", "This campaign is active. The new ad is created paused and won't deliver until activated.");
      if (["DELETED", "ARCHIVED"].includes(c.effectiveStatus ?? "")) err("campaignId", "That campaign is archived or deleted on Meta.");
    }
  } else {
    const r = newCampaignSpecSchema.safeParse(d.newCampaign);
    if (!r.success) err("newCampaign", `New campaign: ${r.error.issues[0]?.message ?? "invalid settings"}`);
    else {
      special = r.data.specialAdCategories;
      campaignHasBudget = r.data.budgetMode === "campaign";
      objective = r.data.objective;
      if (r.data.dailyBudget && !can(access, "budgets.manage", d.companyId)) err("newCampaign", "Setting a campaign budget needs the 'Manage budgets' permission.");
    }
  }

  // Ad set.
  let placements: "automatic" | { publisherPlatforms: string[] } = "automatic";
  if (d.adSetMode === "existing") {
    if (d.campaignMode === "new") err("adSetId", "A new campaign needs a new ad set.");
    const [s] = d.adSetId ? await db.select().from(adSets).where(eq(adSets.id, d.adSetId)) : [];
    if (d.campaignMode === "existing") {
      if (!s) err("adSetId", "Choose an ad set or create a new one.");
      else {
        if (s.campaignId !== d.campaignId) err("adSetId", "The ad set isn't in the selected campaign.");
        const t = s.targeting as { publisher_platforms?: string[] } | null;
        if (t?.publisher_platforms) placements = { publisherPlatforms: t.publisher_platforms };
        const dup = await db
          .select({ id: ads.id })
          .from(ads)
          .innerJoin(adCreatives, eq(adCreatives.metaCreativeId, ads.metaCreativeId))
          .where(and(eq(ads.adSetId, s.id), eq(adCreatives.creativeVariationId, d.creativeVariationId)))
          .limit(1);
        if (dup.length) warn("adSetId", "This creative already has an ad in this ad set.");
      }
    }
  } else {
    const r = newAdSetSpecSchema.safeParse(d.newAdSet);
    if (!r.success) err("newAdSet", `New ad set: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message ?? "invalid settings"}`);
    else {
      const s = r.data;
      placements = s.targeting.placements === "automatic" ? "automatic" : s.targeting.placements;
      if (campaignHasBudget && s.dailyBudget) err("newAdSet", "The campaign uses a campaign budget, so the ad set must not have its own budget.");
      if (!campaignHasBudget && !s.dailyBudget) err("newAdSet", "The ad set needs a daily budget (the campaign has none).");
      if (s.dailyBudget && !can(access, "budgets.manage", d.companyId)) err("newAdSet", "Setting an ad set budget needs the 'Manage budgets' permission.");
      if (s.destinationType === "ON_AD") err("newAdSet", "Instant forms (on-ad lead forms) aren't supported by this wizard yet. Use a Website destination.");
      if (s.optimizationGoal === "OFFSITE_CONVERSIONS" && !(s.pixelId && s.customEventType)) err("newAdSet", "Conversion optimization needs a pixel id and event.");
      if (s.targeting.ageMin > s.targeting.ageMax) err("newAdSet", "Minimum age exceeds maximum age.");
      try {
        buildTargeting(s.targeting as Parameters<typeof buildTargeting>[0], special);
      } catch (e) {
        err("newAdSet", e instanceof Error ? e.message : "Invalid targeting");
      }
      if (objective === "OUTCOME_LEADS" && !["LEAD_GENERATION", "QUALITY_LEAD", "OFFSITE_CONVERSIONS", "LINK_CLICKS", "LANDING_PAGE_VIEWS"].includes(s.optimizationGoal)) warn("newAdSet", `Optimization goal ${s.optimizationGoal} is unusual for a leads campaign.`);
    }
  }
  if (placements !== "automatic" && placements.publisherPlatforms.includes("instagram") && !d.instagramAccountId) warn("instagramAccountId", "Instagram placements are selected but no Instagram account is chosen.");

  // Ad content.
  const ad = d.ad;
  if (!ad.headline) err("ad.headline", "Headline is required.");
  if (!ad.primaryText) err("ad.primaryText", "Primary text is required.");
  if (ad.headline.length > 40) warn("ad.headline", `Headline is ${ad.headline.length} characters; ~40 display without truncation.`);
  if (ad.primaryText.length > 125) warn("ad.primaryText", "Primary text over ~125 characters is truncated behind “See more”.");
  let linkOk = false;
  try {
    const u = new URL(ad.link);
    linkOk = u.protocol === "https:" || u.protocol === "http:";
    if (u.protocol === "http:") warn("ad.link", "Use an https destination URL.");
  } catch {
    /* handled below */
  }
  if (!linkOk) err("ad.link", "Enter a valid destination URL (https://…).");
  else {
    const company = (await db.select({ website: companies.website }).from(companies).where(eq(companies.id, d.companyId)))[0];
    const h = hostOf(ad.link);
    const ch = hostOf(company?.website);
    if (ch && h && h !== ch && !h.endsWith(`.${ch}`)) warn("ad.link", `The destination (${h}) differs from the company website (${ch}).`);
    if (/[?&]utm_/.test(ad.link) && /(^|&)utm_/.test(ad.urlTags)) warn("ad.urlTags", "The URL already contains UTM parameters and tracking adds more; remove one set to avoid duplicates.");
  }
  if (!URL_TAGS_RE.test(ad.urlTags)) err("ad.urlTags", "Tracking parameters must be key=value pairs joined by &.");
  if (!ad.urlTags) info("ad.urlTags", "No tracking parameters — consider a UTM template so results can be attributed in analytics.");
  if (v && (ad.headline !== v.headline || ad.primaryText !== v.primaryText || ad.description !== v.description || ad.cta !== v.cta)) {
    warn("ad", "Ad copy differs from the approved creative copy. Changes made here aren't reviewed by the approver.");
  }

  // Images.
  const assets = v ? await versionAssets(db, v.id, d.creativeVersionNo) : [];
  if (ad.format === "carousel") {
    const cards = assets.filter((a) => a.role.startsWith("card_"));
    if (new Set(cards.map((c) => c.role)).size < 2) err("ad.format", "Carousel ads need at least two card images in the approved version.");
  } else {
    if (!ad.feedMediaId || !assets.some((a) => a.mediaId === ad.feedMediaId)) err("ad.feedMediaId", "Choose the feed image.");
    if (!ad.storyMediaId) info("ad.storyMediaId", "No 9:16 image chosen — Stories and Reels will crop or letterbox the feed image.");
  }

  // Compliance (advisory).
  const c = v?.compliance;
  if (c?.ai?.status === "high_risk" || c?.manual?.status === "high_risk") warn("compliance", "The compliance review flagged this creative as high risk.");
  else if (!c?.ai && !c?.manual) info("compliance", "No compliance check has been recorded for this creative.");
  if (special.length) info("specialAdCategories", `Special Ad Category: ${special.join(", ")} — Meta restricts targeting for this campaign.`);

  return issues;
}

export async function validateDraft(ctx: AuthContext, id: string) {
  const d = await loadDraft(ctx, id, "campaigns.create");
  const issues = await computeIssues(ctx, d);
  const db = await getDb();
  const validation = { issues, checkedAt: new Date().toISOString() };
  await db.update(adDrafts).set({ validation }).where(eq(adDrafts.id, id));
  return { ok: !issues.some((i) => i.level === "error"), ...validation };
}

// ── Meta helpers (images, creative spec) ─────────────────────────────────────

async function uploadImages(ctx: AuthContext, d: Draft, client: Awaited<ReturnType<typeof clientForAdAccount>>["client"], actId: string, mediaIds: string[]) {
  const hashes = { ...(d.progress.imageHashes ?? {}) };
  let changed = false;
  for (const m of [...new Set(mediaIds)]) {
    const key = `${actId}:${m}`;
    if (hashes[key]) continue;
    const f = await getMediaFile(ctx, m);
    const res = await client.post<{ images?: Record<string, { hash: string }> }>(`${actId}/adimages`, { bytes: f.data.toString("base64") });
    const hash = Object.values(res.images ?? {})[0]?.hash;
    if (!hash) throw new AppError("upstream_error", "Meta did not return an image hash for an upload.");
    hashes[key] = hash;
    changed = true;
  }
  if (changed) {
    d.progress = { ...d.progress, imageHashes: hashes };
    const db = await getDb();
    await db.update(adDrafts).set({ progress: d.progress }).where(eq(adDrafts.id, d.id));
  }
  return (mediaId: string) => hashes[`${actId}:${mediaId}`]!;
}

async function creativeSpec(ctx: AuthContext, d: Draft, client: Awaited<ReturnType<typeof clientForAdAccount>>["client"], actId: string) {
  const db = await getDb();
  const [page] = await db.select().from(facebookPages).where(eq(facebookPages.id, d.pageId!));
  const [ig] = d.instagramAccountId ? await db.select().from(instagramAccounts).where(eq(instagramAccounts.id, d.instagramAccountId)) : [];
  const identity = { page_id: page!.pageId, ...(ig ? { instagram_user_id: ig.igUserId } : {}) };
  const ad = d.ad;
  const cta = { type: ad.cta, value: { link: ad.link } };
  if (ad.format === "carousel") {
    const [v] = await db.select().from(creativeVariations).where(eq(creativeVariations.id, d.creativeVariationId));
    const assets = (await versionAssets(db, d.creativeVariationId, d.creativeVersionNo)).filter((a) => a.role.startsWith("card_"));
    const byCard = new Map<string, (typeof assets)[number]>();
    for (const a of assets.sort((x, y) => Number(y.width === y.height) - Number(x.width === x.height))) if (!byCard.has(a.role)) byCard.set(a.role, a);
    const cards = [...byCard.entries()].sort(([a], [b]) => Number(a.slice(5)) - Number(b.slice(5)));
    const hash = await uploadImages(ctx, d, client, actId, cards.map(([, a]) => a.mediaId));
    return {
      object_story_spec: {
        ...identity,
        link_data: {
          link: ad.link,
          message: ad.primaryText,
          multi_share_optimized: true,
          call_to_action: cta,
          child_attachments: cards.map(([role, a]) => {
            const card = v?.cards?.[Number(role.slice(5)) - 1];
            return { link: ad.link, image_hash: hash(a.mediaId), name: (card?.headline || ad.headline).slice(0, 255), description: (card?.description || ad.description || "").slice(0, 255), call_to_action: cta };
          }),
        },
      },
    };
  }
  const ids = [ad.feedMediaId!, ...(ad.storyMediaId ? [ad.storyMediaId] : [])];
  const hash = await uploadImages(ctx, d, client, actId, ids);
  if (!ad.storyMediaId) {
    return {
      object_story_spec: {
        ...identity,
        link_data: { link: ad.link, message: ad.primaryText, name: ad.headline, ...(ad.description ? { description: ad.description } : {}), image_hash: hash(ad.feedMediaId!), call_to_action: cta },
      },
    };
  }
  // Placement asset customization: feed image for feeds, 9:16 image for Stories/Reels.
  return {
    object_story_spec: identity,
    asset_feed_spec: {
      images: [
        { hash: hash(ad.feedMediaId!), adlabels: [{ name: "apex_feed" }] },
        { hash: hash(ad.storyMediaId), adlabels: [{ name: "apex_vertical" }] },
      ],
      bodies: [{ text: ad.primaryText }],
      titles: [{ text: ad.headline }],
      ...(ad.description ? { descriptions: [{ text: ad.description }] } : {}),
      link_urls: [{ website_url: ad.link }],
      call_to_action_types: [ad.cta],
      ad_formats: ["SINGLE_IMAGE"],
      asset_customization_rules: [
        { customization_spec: { publisher_platforms: ["facebook", "instagram"], facebook_positions: ["feed", "marketplace", "video_feeds", "search"], instagram_positions: ["stream", "explore"] }, image_label: { name: "apex_feed" }, priority: 1 },
        { customization_spec: { publisher_platforms: ["facebook", "instagram"], facebook_positions: ["story", "facebook_reels"], instagram_positions: ["story", "reels"] }, image_label: { name: "apex_vertical" }, priority: 2 },
      ],
    },
  };
}

/** Meta's official placement preview of the draft (uploads images to the ad account; creates no ad). */
export async function previewDraft(ctx: AuthContext, id: string, format: string) {
  if (!(PREVIEW_FORMATS as readonly string[]).includes(format)) throw badRequest("Unsupported preview format");
  const d = await loadDraft(ctx, id, "campaigns.create");
  const blocking = (await computeIssues(ctx, d)).filter((i) => i.level === "error" && ["creative", "adAccountId", "pageId", "ad.feedMediaId", "ad.format", "ad.link", "ad.headline", "ad.primaryText"].includes(i.field));
  if (blocking.length) throw badRequest(`Fix before previewing: ${blocking[0]!.message}`);
  const db = await getDb();
  const [acct] = await db.select().from(metaAdAccounts).where(eq(metaAdAccounts.id, d.adAccountId!));
  const { client, connection } = await clientForAdAccount(ctx.organizationId, acct!.id);
  let res: { data?: { body?: string }[] };
  try {
    const spec = await creativeSpec(ctx, d, client, acct!.actId);
    res = await client.get(`${acct!.actId}/generatepreviews`, { creative: spec, ad_format: format });
  } catch (e) {
    if (e instanceof AppError) throw e;
    return toAppError(e, connection.id);
  }
  const src = (res.data?.[0]?.body ?? "").match(/src="([^"]+)"/)?.[1]?.replace(/&amp;/g, "&");
  if (!src) throw new AppError("upstream_error", "Meta returned no preview for this placement (it may not support this creative).");
  const url = new URL(src);
  if (url.protocol !== "https:" || !(url.hostname === "facebook.com" || url.hostname.endsWith(".facebook.com"))) throw new AppError("upstream_error", "Unexpected preview source returned by Meta.");
  return { format, src: url.toString() };
}

// ── Publish ──────────────────────────────────────────────────────────────────

async function publishSummary(d: Draft) {
  const db = await getDb();
  const [acct] = await db.select().from(metaAdAccounts).where(eq(metaAdAccounts.id, d.adAccountId!));
  const cur = acct?.currency ?? null;
  const steps: string[] = [];
  if (d.campaignMode === "new" && !d.progress.campaignId) {
    const c = d.newCampaign!;
    steps.push(`Create campaign “${c.name}” (${c.objective.replace("OUTCOME_", "").toLowerCase()}${c.budgetMode === "campaign" ? `, campaign budget ${formatMinor(c.dailyBudget, cur)}/day` : ""}) — PAUSED`);
  } else {
    const [c] = await db.select({ name: campaigns.name }).from(campaigns).where(eq(campaigns.id, d.campaignId ?? d.progress.campaignId!));
    steps.push(`Use existing campaign “${c?.name ?? "?"}”`);
  }
  if (d.adSetMode === "new" && !d.progress.adSetId) {
    const s = d.newAdSet!;
    steps.push(`Create ad set “${s.name}” (${s.targeting.countries.join(", ")}, ages ${s.targeting.ageMin}–${s.targeting.ageMax}${s.dailyBudget ? `, ${formatMinor(s.dailyBudget, cur)}/day` : ""}) — PAUSED`);
  } else {
    const [s] = await db.select({ name: adSets.name }).from(adSets).where(eq(adSets.id, d.adSetId ?? d.progress.adSetId!));
    steps.push(`Use existing ad set “${s?.name ?? "?"}”`);
  }
  steps.push(`Upload image${d.ad.format === "carousel" || d.ad.storyMediaId ? "s" : ""} and create the ${d.ad.format === "carousel" ? "carousel" : d.ad.storyMediaId ? "placement-customised" : "single-image"} creative`);
  steps.push(`Create ad “${d.ad.name}” — PAUSED`);
  return { steps, adAccount: acct ? `${acct.name} (${acct.actId})` : "", currency: cur, note: SPEND_NOTE };
}

export const publishSchema = z.object({ confirmationToken: z.string().max(200).optional() });

/**
 * Two-step publish. Without a token: validate and return the exact plan + a one-time token bound to this
 * draft revision. With the token: create everything on Meta PAUSED, saving progress after each step.
 */
export async function publishDraft(ctx: AuthContext, id: string, raw: unknown) {
  const { confirmationToken } = publishSchema.parse(raw ?? {});
  const d = await loadDraft(ctx, id, "campaigns.create");
  if (d.status === "published") throw conflict("This draft is already published.");
  if (d.status === "publishing") throw conflict("This draft is being published right now.");
  const issues = await computeIssues(ctx, d);
  const db = await getDb();
  await db.update(adDrafts).set({ validation: { issues, checkedAt: new Date().toISOString() } }).where(eq(adDrafts.id, id));
  if (issues.some((i) => i.level === "error")) throw new AppError("validation_failed", "Fix the errors before publishing.", { issues });

  // Bound to the exact content reviewed: any edit after review invalidates the token.
  const payload = {
    draftId: d.id,
    creativeVersionNo: d.creativeVersionNo,
    adAccountId: d.adAccountId,
    pageId: d.pageId,
    instagramAccountId: d.instagramAccountId,
    campaignMode: d.campaignMode,
    campaignId: d.campaignId,
    newCampaign: d.newCampaign,
    adSetMode: d.adSetMode,
    adSetId: d.adSetId,
    newAdSet: d.newAdSet,
    ad: d.ad,
  };
  if (!confirmationToken) {
    const summary = await publishSummary(d);
    const issued = await issueConfirmation(ctx, "publish_draft", payload, summary);
    return { status: "confirmation_required" as const, ...issued, summary, warnings: issues.filter((i) => i.level !== "error") };
  }
  await consumeConfirmation(ctx, confirmationToken, "publish_draft", payload);

  // Claim the draft (prevents double publishing; edits are refused while it's "publishing"). If someone
  // edited the draft between the confirmation check and the claim, release it: we only ever publish
  // exactly the content the user confirmed.
  const [claimed] = await db.update(adDrafts).set({ status: "publishing", lastError: null }).where(and(eq(adDrafts.id, id), inArray(adDrafts.status, ["draft", "failed"]))).returning();
  if (!claimed) throw conflict("This draft is already being published.");
  const { draftId: _draftId, ...confirmedFields } = payload;
  const claimedFields = Object.fromEntries(Object.keys(confirmedFields).map((k) => [k, claimed[k as keyof typeof claimed]]));
  if (canonical(claimedFields) !== canonical(confirmedFields)) {
    await db.update(adDrafts).set({ status: d.status }).where(and(eq(adDrafts.id, id), eq(adDrafts.status, "publishing")));
    throw conflict("This draft changed after you confirmed it. Review it and publish again.");
  }
  const draft = claimed;
  const save = async (p: Partial<DraftProgress>, extra: Partial<Draft> = {}) => {
    draft.progress = { ...draft.progress, ...p };
    await db.update(adDrafts).set({ progress: draft.progress, ...extra }).where(eq(adDrafts.id, id));
  };

  const [acct] = await db.select().from(metaAdAccounts).where(eq(metaAdAccounts.id, draft.adAccountId!));
  const { client, connection } = await clientForAdAccount(ctx.organizationId, acct!.id);
  try {
    // 1. Campaign
    let campaignId = draft.campaignMode === "existing" ? draft.campaignId! : draft.progress.campaignId;
    if (!campaignId) {
      const c = await createCampaign(ctx, { adAccountId: acct!.id, ...draft.newCampaign! });
      campaignId = (c as { id: string }).id;
      await save({ campaignId }, { campaignMode: "existing", campaignId });
    }
    // 2. Ad set
    let adSetId = draft.adSetMode === "existing" ? draft.adSetId! : draft.progress.adSetId;
    if (!adSetId) {
      const s = draft.newAdSet!;
      const needsPage = ["LEAD_GENERATION", "QUALITY_LEAD"].includes(s.optimizationGoal);
      const row = await createAdSet(ctx, { ...s, campaignId, pageId: needsPage ? draft.pageId! : undefined });
      adSetId = (row as { id: string }).id;
      await save({ adSetId }, { adSetMode: "existing", adSetId });
    }
    const [adSet] = await db.select().from(adSets).where(eq(adSets.id, adSetId));
    // 3. Creative
    let metaCreativeId = draft.progress.metaCreativeId;
    const spec = await creativeSpec(ctx, draft, client, acct!.actId);
    if (!metaCreativeId) {
      const cr = await client.post<{ id: string }>(`${acct!.actId}/adcreatives`, { name: `${draft.ad.name} — creative`, ...spec, ...(draft.ad.urlTags ? { url_tags: draft.ad.urlTags } : {}) });
      metaCreativeId = cr.id;
      await save({ metaCreativeId });
    }
    // 4. Ad (PAUSED)
    let metaAdId = draft.progress.metaAdId;
    if (!metaAdId) {
      const ad = await client.post<{ id: string }>(`${acct!.actId}/ads`, { name: draft.ad.name, adset_id: adSet!.metaAdSetId, creative: { creative_id: metaCreativeId }, status: CREATE_STATUS });
      metaAdId = ad.id;
      await save({ metaAdId });
    }
    // 5. Local mirror + record
    await db
      .insert(adCreatives)
      .values({
        organizationId: ctx.organizationId,
        companyId: draft.companyId,
        adAccountId: acct!.id,
        metaCreativeId,
        name: `${draft.ad.name} — creative`,
        format: draft.ad.format === "carousel" ? "carousel" : draft.ad.storyMediaId ? "single_image_placement" : "single_image",
        objectStorySpec: spec as unknown as Record<string, unknown>,
        creativeVariationId: draft.creativeVariationId,
        creativeVersionNo: draft.creativeVersionNo,
      })
      .onConflictDoNothing();
    const [adRow] = await db
      .insert(ads)
      .values({ organizationId: ctx.organizationId, companyId: draft.companyId, adAccountId: acct!.id, adSetId, metaAdSetId: adSet!.metaAdSetId, metaAdId, metaCreativeId, name: draft.ad.name, status: CREATE_STATUS, effectiveStatus: CREATE_STATUS, publishedBy: ctx.userId, publishedAt: new Date(), lastSyncedAt: new Date() })
      .onConflictDoNothing()
      .returning();
    const [existingAd] = adRow ? [adRow] : await db.select().from(ads).where(and(eq(ads.organizationId, ctx.organizationId), eq(ads.metaAdId, metaAdId)));
    await save({ adId: existingAd!.id }, { status: "published", publishedAdId: existingAd!.id, publishedAt: new Date(), publishedBy: ctx.userId, lastError: null });
    await recordAudit(ctx, {
      action: "publish.ad_published_paused",
      entityType: "ad_draft",
      entityId: id,
      companyId: draft.companyId,
      newValue: { metaAdId, metaCreativeId, adSetId, campaignId, creativeId: draft.creativeVariationId, versionNo: draft.creativeVersionNo, status: CREATE_STATUS, urlTags: draft.ad.urlTags },
    });
    const [v] = await db.select({ createdBy: creativeVariations.createdBy, title: creativeVariations.title }).from(creativeVariations).where(eq(creativeVariations.id, draft.creativeVariationId));
    const to = new Set([draft.createdBy, v?.createdBy].filter((x): x is string => Boolean(x) && x !== ctx.userId));
    await notify([...to].map((userId) => ({ organizationId: ctx.organizationId, userId, companyId: draft.companyId, type: "publish.ad_published", title: `“${v?.title ?? draft.ad.name}” was published to Meta (paused)`, link: `/publishing/${id}`, email: true })));
    await emitAutomationEvent(ctx.organizationId, "ad.published", { companyId: draft.companyId, creativeId: draft.creativeVariationId, draftId: id, actorId: ctx.userId });
    return { status: "published" as const, draft: (await db.select().from(adDrafts).where(eq(adDrafts.id, id)))[0]! };
  } catch (raw) {
    // Map Meta errors to user-facing messages (Meta's error_user_msg) before recording them.
    let e: unknown = raw;
    if (!(raw instanceof AppError)) {
      try {
        await toAppError(raw, connection.id);
      } catch (mapped) {
        e = mapped;
      }
    }
    const message = e instanceof Error ? e.message.slice(0, 1000) : "Publishing failed";
    await db.update(adDrafts).set({ status: "failed", lastError: message }).where(eq(adDrafts.id, id));
    await recordAudit(ctx, { action: "publish.ad_published_paused", entityType: "ad_draft", entityId: id, companyId: draft.companyId, newValue: { progress: draft.progress, error: message }, status: "failure" });
    throw e;
  }
}

/** Objects created for a published draft (for activation controls). */
export async function publishedObjects(ctx: AuthContext, id: string) {
  const d = await loadDraft(ctx, id);
  const db = await getDb();
  const [ad] = d.publishedAdId ? await db.select().from(ads).where(eq(ads.id, d.publishedAdId)) : [];
  const [set] = ad?.adSetId ? await db.select().from(adSets).where(eq(adSets.id, ad.adSetId)) : [];
  const [camp] = set?.campaignId ? await db.select().from(campaigns).where(eq(campaigns.id, set.campaignId)) : [];
  return { ad: ad ?? null, adSet: set ?? null, campaign: camp ?? null };
}
