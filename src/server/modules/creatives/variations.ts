import "server-only";
import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import {
  APPROVAL_STATUSES,
  companies,
  companyBrandGuidelines,
  creativeAssets,
  creativeRequests,
  creativeVariations,
  creativeVersions,
  mediaLibrary,
  users,
  type CreativeContent,
} from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere, authorizeCompany, can, companiesWithPermission, getAccess } from "@/server/modules/rbac/access";
import { recordAudit, diff } from "@/server/modules/audit/service";
import { notify } from "@/server/modules/notifications/service";
import { badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import { insertJob } from "@/server/modules/ai/queue";
import { COMPLIANCE_DISCLAIMER } from "@/server/modules/ai/tasks";
import { CTA_TYPES } from "@/lib/validation/meta";
import { checkVariationCompliance } from "./generation";
import { afterContentChange, contentOf, createVersion, eligibleApprovers, loadVariation, statusAfterChange, versionAssets, type AssetInput, type Variation } from "./shared";

const IN_PROGRESS = ["pending", "queued", "processing"] as const;

export async function requireIdle(v: Variation) {
  if ((IN_PROGRESS as readonly string[]).includes(v.generationStatus)) throw conflict("This creative is still being generated. Wait for it to finish (or cancel it) before editing.");
}

const approvalAfterChange = statusAfterChange;

/** Re-approval / revision-uploaded handling after any new version (Phase 5 rules). */
async function notifyReapproval(after: Variation, before: Variation["approvalStatus"], ctx?: AuthContext) {
  await afterContentChange(before, after, ctx ? { id: ctx.userId, name: ctx.name } : null);
}

// ── Read ─────────────────────────────────────────────────────────────────────

export const creativeListQuery = z.object({
  companyId: z.uuid().optional(),
  approvalStatus: z.enum(APPROVAL_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** Creatives in visible companies (used by the "existing creative" picker and later by approvals). */
export async function listCreatives(ctx: AuthContext, raw: unknown = {}) {
  const q = creativeListQuery.parse(raw ?? {});
  await authorizeAnywhere(ctx, "creatives.view");
  const scope = await companiesWithPermission(ctx, "creatives.view");
  if (scope !== "all" && !scope.length) return [];
  const db = await getDb();
  const conds: SQL[] = [eq(creativeVariations.organizationId, ctx.organizationId), isNull(creativeVariations.deletedAt), eq(creativeVariations.generationStatus, "completed")];
  if (scope !== "all") conds.push(inArray(creativeVariations.companyId, scope));
  if (q.companyId) conds.push(eq(creativeVariations.companyId, q.companyId));
  if (q.approvalStatus) conds.push(eq(creativeVariations.approvalStatus, q.approvalStatus));
  if (q.q) conds.push(sql`(${creativeVariations.title} ilike ${`%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`} or ${creativeVariations.headline} ilike ${`%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`})`);
  const rows = await db
    .select({ v: creativeVariations, companyName: companies.name })
    .from(creativeVariations)
    .innerJoin(companies, eq(companies.id, creativeVariations.companyId))
    .where(and(...conds))
    .orderBy(desc(creativeVariations.updatedAt))
    .limit(q.limit);
  return Promise.all(
    rows.map(async (r) => {
      const assets = await versionAssets(db, r.v.id, r.v.currentVersionNo);
      return { id: r.v.id, title: r.v.title, headline: r.v.headline, companyId: r.v.companyId, companyName: r.companyName, creativeType: r.v.creativeType, approvalStatus: r.v.approvalStatus, thumbnailMediaId: assets[0]?.mediaId ?? null, updatedAt: r.v.updatedAt };
    }),
  );
}

export async function getCreative(ctx: AuthContext, id: string) {
  const v = await loadVariation(ctx, id);
  const db = await getDb();
  const [[company], [brand], versions, assets, [approver], [request]] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, v.companyId)),
    db.select().from(companyBrandGuidelines).where(eq(companyBrandGuidelines.companyId, v.companyId)),
    db
      .select({ id: creativeVersions.id, versionNo: creativeVersions.versionNo, changeNote: creativeVersions.changeNote, createdAt: creativeVersions.createdAt, createdByName: users.name, content: creativeVersions.content })
      .from(creativeVersions)
      .leftJoin(users, eq(users.id, creativeVersions.createdBy))
      .where(eq(creativeVersions.variationId, id))
      .orderBy(desc(creativeVersions.versionNo)),
    versionAssets(db, id, v.currentVersionNo),
    v.assignedApproverId ? db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, v.assignedApproverId)) : Promise.resolve([]),
    v.requestId ? db.select({ id: creativeRequests.id, title: creativeRequests.title, options: creativeRequests.options }).from(creativeRequests).where(eq(creativeRequests.id, v.requestId)) : Promise.resolve([]),
  ]);
  const versionAssetRows = versions.length
    ? await db
        .select({ versionId: creativeAssets.versionId, mediaId: creativeAssets.mediaId, role: creativeAssets.role, sizeKey: creativeAssets.sizeKey })
        .from(creativeAssets)
        .where(eq(creativeAssets.variationId, id))
    : [];
  const access = await getAccess(ctx);
  return {
    ...v,
    companyName: company?.name ?? "",
    company: company
      ? { id: company.id, name: company.name, website: company.website, phone: company.primaryContactPhone, serviceArea: company.serviceArea, targetAudience: company.targetAudience, hasLogo: Boolean(company.logoKey) }
      : null,
    brand: brand
      ? { primaryColor: brand.primaryColor, secondaryColor: brand.secondaryColor, accentColor: brand.accentColor, toneOfVoice: brand.toneOfVoice, disclaimers: brand.disclaimers, complianceRules: brand.complianceRules, doNotUse: brand.doNotUse }
      : null,
    assets,
    versions: versions.map((ver) => ({ ...ver, assets: versionAssetRows.filter((a) => a.versionId === ver.id) })),
    approver: approver ?? null,
    request: request ? { id: request.id, title: request.title, options: request.options } : null,
    complianceDisclaimer: COMPLIANCE_DISCLAIMER,
    permissions: {
      edit: can(access, "creatives.generate", v.companyId),
      assign: can(access, "creatives.assign", v.companyId),
      review: can(access, "creatives.approve", v.companyId) || can(access, "creatives.generate", v.companyId),
      media: can(access, "media.manage", v.companyId),
    },
  };
}

// ── Edit copy (new version) ──────────────────────────────────────────────────

export const creativePatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    headline: z.string().trim().max(255),
    primaryText: z.string().trim().max(2200),
    description: z.string().trim().max(255),
    cta: z.enum(CTA_TYPES),
    destinationUrl: z.url({ protocol: /^https?$/ }).max(2000).nullable(),
    notes: z.string().trim().max(2000).nullable(),
    imagePrompt: z.string().trim().max(4000).nullable(),
    cards: z.array(z.object({ headline: z.string().trim().max(255), description: z.string().trim().max(255), imagePrompt: z.string().trim().max(4000) })).min(2).max(10).nullable(),
    changeNote: z.string().trim().max(300).optional(),
  })
  .partial();

export async function updateCreative(ctx: AuthContext, id: string, raw: unknown) {
  const patch = creativePatchSchema.parse(raw);
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, "creatives.generate", v.companyId);
  await requireIdle(v);
  const { changeNote, ...fields } = patch;
  const before = contentOf(v);
  if (fields.cards !== undefined && v.creativeType !== "carousel") throw badRequest("Only carousel creatives have cards.");
  if (fields.cards && v.cards && fields.cards.length !== v.cards.length) throw badRequest("Card count can't change; regenerate the creative to change the number of cards.");
  const content: CreativeContent = { ...before, ...fields } as CreativeContent;
  const changes = diff(before as unknown as Record<string, unknown>, fields as Record<string, unknown>);
  if (!changes.changed) return getCreative(ctx, id);
  const db = await getDb();
  const assets = await versionAssets(db, v.id, v.currentVersionNo);
  const { variation } = await db.transaction((tx) =>
    createVersion(tx, v, {
      content,
      assets: assets.map((a): AssetInput => ({ mediaId: a.mediaId, role: a.role, sizeKey: a.sizeKey, width: a.width, height: a.height })),
      changeNote: changeNote || "Copy edited",
      createdBy: ctx.userId,
      extra: approvalAfterChange(v),
    }),
  );
  await notifyReapproval(variation, v.approvalStatus, ctx);
  await recordAudit(ctx, { action: "creative.update", entityType: "creative", entityId: id, companyId: v.companyId, previousValue: changes.prev, newValue: { ...changes.next, versionNo: variation.currentVersionNo } });
  return getCreative(ctx, id);
}

/** Attach a media-library image to a size slot (replacing that slot) as a new version. */
export const attachSchema = z.object({ mediaId: z.uuid(), role: z.string().regex(/^(primary|card_([1-9]|10))$/).default("primary"), sizeKey: z.string().regex(/^\d{3,4}x\d{3,4}$/).optional() });

export async function attachMedia(ctx: AuthContext, id: string, raw: unknown) {
  const data = attachSchema.parse(raw);
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, "creatives.generate", v.companyId);
  await requireIdle(v);
  const db = await getDb();
  const [m] = await db.select().from(mediaLibrary).where(and(eq(mediaLibrary.id, data.mediaId), eq(mediaLibrary.organizationId, ctx.organizationId), isNull(mediaLibrary.deletedAt)));
  if (!m) throw notFound("Media");
  if (m.companyId !== v.companyId) throw badRequest("The image belongs to a different company's library.");
  if (m.kind !== "image" || !m.width || !m.height) throw badRequest("Only images can be attached to this creative.");
  if (data.role !== "primary" && v.creativeType !== "carousel") throw badRequest("Card slots exist only on carousels.");
  const sizeKey = data.sizeKey ?? `${m.width}x${m.height}`;
  const current = await versionAssets(db, v.id, v.currentVersionNo);
  const next: AssetInput[] = current
    .filter((a) => !(a.role === data.role && a.sizeKey === sizeKey))
    .map((a) => ({ mediaId: a.mediaId, role: a.role, sizeKey: a.sizeKey, width: a.width, height: a.height }));
  next.push({ mediaId: m.id, role: data.role, sizeKey, width: m.width, height: m.height });
  const { variation } = await db.transaction((tx) =>
    createVersion(tx, v, { content: contentOf(v), assets: next, changeNote: `Image ${sizeKey} (${data.role}) replaced from media library`, createdBy: ctx.userId, extra: approvalAfterChange(v) }),
  );
  await notifyReapproval(variation, v.approvalStatus, ctx);
  await recordAudit(ctx, { action: "creative.attach_media", entityType: "creative", entityId: id, companyId: v.companyId, newValue: { mediaId: m.id, role: data.role, sizeKey, versionNo: variation.currentVersionNo } });
  return getCreative(ctx, id);
}

/** Remove an image slot (new version). */
export async function removeAsset(ctx: AuthContext, id: string, raw: unknown) {
  const data = z.object({ role: z.string().max(20), sizeKey: z.string().max(20) }).parse(raw);
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, "creatives.generate", v.companyId);
  await requireIdle(v);
  const db = await getDb();
  const current = await versionAssets(db, v.id, v.currentVersionNo);
  const next = current.filter((a) => !(a.role === data.role && a.sizeKey === data.sizeKey));
  if (next.length === current.length) throw notFound("Image");
  const { variation } = await db.transaction((tx) =>
    createVersion(tx, v, { content: contentOf(v), assets: next.map((a) => ({ mediaId: a.mediaId, role: a.role, sizeKey: a.sizeKey, width: a.width, height: a.height })), changeNote: `Removed ${data.sizeKey} (${data.role})`, createdBy: ctx.userId, extra: approvalAfterChange(v) }),
  );
  await notifyReapproval(variation, v.approvalStatus, ctx);
  await recordAudit(ctx, { action: "creative.remove_asset", entityType: "creative", entityId: id, companyId: v.companyId, newValue: { ...data, versionNo: variation.currentVersionNo } });
  return getCreative(ctx, id);
}

/** Restore an earlier version's content and images as a new version. */
export async function restoreVersion(ctx: AuthContext, id: string, versionNo: number) {
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, "creatives.generate", v.companyId);
  await requireIdle(v);
  const db = await getDb();
  const [ver] = await db.select().from(creativeVersions).where(and(eq(creativeVersions.variationId, id), eq(creativeVersions.versionNo, versionNo)));
  if (!ver) throw notFound("Version");
  if (versionNo === v.currentVersionNo) throw conflict("That is already the current version.");
  const assets = await versionAssets(db, id, versionNo);
  const { variation } = await db.transaction((tx) =>
    createVersion(tx, v, { content: ver.content, assets: assets.map((a) => ({ mediaId: a.mediaId, role: a.role, sizeKey: a.sizeKey, width: a.width, height: a.height })), changeNote: `Restored version ${versionNo}`, createdBy: ctx.userId, extra: approvalAfterChange(v) }),
  );
  await notifyReapproval(variation, v.approvalStatus, ctx);
  await recordAudit(ctx, { action: "creative.restore_version", entityType: "creative", entityId: id, companyId: v.companyId, newValue: { from: versionNo, versionNo: variation.currentVersionNo } });
  return getCreative(ctx, id);
}

/** Queue new images for this creative (uses the request's image provider and sizes). */
export async function regenerateImages(ctx: AuthContext, id: string, raw: unknown) {
  const data = z.object({ imagePrompt: z.string().trim().min(5).max(4000).optional() }).parse(raw ?? {});
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, "creatives.generate", v.companyId);
  await requireIdle(v);
  const db = await getDb();
  const [req] = v.requestId ? await db.select().from(creativeRequests).where(eq(creativeRequests.id, v.requestId)) : [];
  if (!req || !req.imageProviderKey) throw badRequest("This creative has no image settings to regenerate from.");
  if (data.imagePrompt && v.creativeType === "carousel") throw badRequest("Edit card image prompts in the copy editor, then regenerate.");
  await db.transaction(async (tx) => {
    if (data.imagePrompt && data.imagePrompt !== v.imagePrompt) {
      const assets = await versionAssets(tx, v.id, v.currentVersionNo);
      await createVersion(tx, v, { content: { ...contentOf(v), imagePrompt: data.imagePrompt }, assets: assets.map((a) => ({ mediaId: a.mediaId, role: a.role, sizeKey: a.sizeKey, width: a.width, height: a.height })), changeNote: "Image prompt edited", createdBy: ctx.userId });
    }
    const job = await insertJob({ organizationId: v.organizationId, companyId: v.companyId, createdBy: ctx.userId, jobType: "creative.image", input: { companyId: v.companyId, variationId: v.id }, providerKey: req.imageProviderKey, model: req.imageModel }, tx);
    await tx.update(creativeVariations).set({ generationStatus: "queued", generationError: null, imageJobId: job.id }).where(eq(creativeVariations.id, v.id));
    await tx.update(creativeRequests).set({ state: "active", notifiedAt: null }).where(eq(creativeRequests.id, req.id));
  });
  await recordAudit(ctx, { action: "creative.regenerate", entityType: "creative", entityId: id, companyId: v.companyId });
  return getCreative(ctx, id);
}

// ── Compliance ───────────────────────────────────────────────────────────────

export async function runCompliance(ctx: AuthContext, id: string) {
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, "creatives.generate", v.companyId);
  await requireIdle(v);
  const r = await checkVariationCompliance(ctx, v);
  await recordAudit(ctx, { action: "creative.compliance_check", entityType: "creative", entityId: id, companyId: v.companyId, newValue: { status: r.compliance.ai?.status, versionNo: v.currentVersionNo } });
  return { compliance: r.compliance, disclaimer: r.disclaimer };
}

export const manualReviewSchema = z.object({ status: z.enum(["pass", "needs_review", "high_risk"]), note: z.string().trim().min(3, "Add a short note").max(2000) });

export async function manualComplianceReview(ctx: AuthContext, id: string, raw: unknown) {
  const data = manualReviewSchema.parse(raw);
  const v = await loadVariation(ctx, id);
  const access = await getAccess(ctx);
  if (!can(access, "creatives.approve", v.companyId) && !can(access, "creatives.generate", v.companyId)) throw forbidden();
  const db = await getDb();
  const manual = { ...data, reviewedBy: ctx.userId, reviewedByName: ctx.name, reviewedAt: new Date().toISOString(), versionNo: v.currentVersionNo };
  const [row] = await db.update(creativeVariations).set({ compliance: { ...v.compliance, manual } }).where(eq(creativeVariations.id, id)).returning();
  await recordAudit(ctx, { action: "creative.compliance_manual", entityType: "creative", entityId: id, companyId: v.companyId, newValue: { status: data.status, versionNo: v.currentVersionNo } });
  return { compliance: row!.compliance };
}

// ── Approvers ────────────────────────────────────────────────────────────────
// Submission, decisions, comments and history live in `@/server/modules/approvals/service`.

export async function listApprovers(ctx: AuthContext, companyId: string) {
  await authorizeCompany(ctx, "creatives.view", companyId);
  return eligibleApprovers(ctx.organizationId, companyId);
}

export async function deleteCreative(ctx: AuthContext, id: string) {
  const v = await loadVariation(ctx, id);
  await authorizeCompany(ctx, "creatives.generate", v.companyId);
  await requireIdle(v);
  const db = await getDb();
  await db.update(creativeVariations).set({ deletedAt: new Date() }).where(eq(creativeVariations.id, id));
  await recordAudit(ctx, { action: "creative.delete", entityType: "creative", entityId: id, companyId: v.companyId, previousValue: { title: v.title, approvalStatus: v.approvalStatus } });
}
