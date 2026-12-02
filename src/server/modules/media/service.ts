import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/server/db/client";
import { campaigns, companies, creativeAssets, creativeVariations, mediaLibrary, users, type MediaKind, type MediaSource } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere, authorizeCompany, companiesWithPermission, getAccess, can } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import { IMAGE_TYPES, VIDEO_TYPES, sniffImage, sniffVideo, storage } from "@/server/modules/storage";
import { normalizeUpload } from "@/server/modules/creatives/imaging";

export const MEDIA_IMAGE_MAX_BYTES = 15 * 1024 * 1024;
export const MEDIA_VIDEO_MAX_BYTES = 100 * 1024 * 1024;

type Media = typeof mediaLibrary.$inferSelect;

const tagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(40)
  .regex(/^[\p{L}\p{N} _.-]+$/u, "Tags may contain letters, numbers, spaces, - _ .");
const tagsSchema = z.array(tagSchema).max(30).transform((t) => [...new Set(t)]);
const filenameSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !/[\\/\x00-\x1f]/.test(v), "Filename can't contain slashes or control characters");

function escapeLike(v: string) {
  return v.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** Store bytes + insert the library row. Callers authorize first. */
export async function storeMedia(
  input: {
    organizationId: string;
    companyId: string;
    buf: Buffer;
    mimeType: string;
    kind: MediaKind;
    source: MediaSource;
    filename: string;
    width?: number | null;
    height?: number | null;
    tags?: string[];
    title?: string | null;
    notes?: string | null;
    campaignId?: string | null;
    aiJobId?: string | null;
    uploadedBy?: string | null;
    rootId?: string | null;
    versionNo?: number;
  },
  db?: DbOrTx,
) {
  const ext = (input.kind === "video" ? VIDEO_TYPES[input.mimeType as keyof typeof VIDEO_TYPES]?.ext : IMAGE_TYPES[input.mimeType as keyof typeof IMAGE_TYPES]?.ext) ?? "bin";
  const key = `org/${input.organizationId}/company/${input.companyId}/media/${randomUUID()}.${ext}`;
  await storage().put(key, input.buf, input.mimeType);
  const conn = db ?? (await getDb());
  const [row] = await conn
    .insert(mediaLibrary)
    .values({
      organizationId: input.organizationId,
      companyId: input.companyId,
      campaignId: input.campaignId ?? null,
      storageKey: key,
      filename: input.filename,
      title: input.title ?? null,
      notes: input.notes ?? null,
      mimeType: input.mimeType,
      sizeBytes: input.buf.length,
      width: input.width ?? null,
      height: input.height ?? null,
      kind: input.kind,
      source: input.source,
      tags: input.tags ?? [],
      checksum: createHash("sha256").update(input.buf).digest("hex"),
      rootId: input.rootId ?? null,
      versionNo: input.versionNo ?? 1,
      aiJobId: input.aiJobId ?? null,
      uploadedBy: input.uploadedBy ?? null,
    })
    .returning();
  return row!;
}

/** Validate + normalise an uploaded file (type from magic bytes; images re-encoded to strip metadata). */
export async function readMediaUpload(file: File | null) {
  if (!file || typeof file === "string") throw badRequest("No file provided");
  if (file.size === 0) throw badRequest("File is empty");
  if (file.size > MEDIA_VIDEO_MAX_BYTES) throw badRequest("File exceeds the 100 MB limit");
  const raw = Buffer.from(await file.arrayBuffer());
  const image = sniffImage(raw);
  if (image) {
    if (raw.length > MEDIA_IMAGE_MAX_BYTES) throw badRequest("Images are limited to 15 MB");
    try {
      const n = await normalizeUpload(raw, image);
      return { buf: n.buf, mimeType: image, kind: "image" as const, width: n.width, height: n.height };
    } catch {
      throw badRequest("The image could not be decoded. It may be corrupt or too large (max 50 megapixels).");
    }
  }
  const video = sniffVideo(raw);
  if (video) return { buf: raw, mimeType: video, kind: "video" as const, width: null, height: null };
  throw badRequest("Unsupported file type. Use PNG, JPEG, WebP, MP4 or WebM.");
}

function cleanFilename(name: string | undefined, fallbackExt: string) {
  const base = (name ?? "").split(/[\\/]/).pop()!.replace(/[\x00-\x1f]/g, "").trim().slice(0, 200);
  return base || `upload.${fallbackExt}`;
}

async function assertCampaign(ctx: AuthContext, campaignId: string | null | undefined, companyId: string) {
  if (!campaignId) return;
  const db = await getDb();
  const [c] = await db.select({ id: campaigns.id, companyId: campaigns.companyId }).from(campaigns).where(and(eq(campaigns.id, campaignId), eq(campaigns.organizationId, ctx.organizationId)));
  if (!c) throw notFound("Campaign");
  if (c.companyId !== companyId) throw badRequest("The campaign belongs to a different company.");
}

// ── Queries ──────────────────────────────────────────────────────────────────

export const mediaListQuery = z.object({
  companyId: z.uuid().optional(),
  kind: z.enum(["image", "video"]).optional(),
  source: z.enum(["ai_generated", "uploaded"]).optional(),
  status: z.enum(["approved", "rejected", "pending", "draft", "unused", "published"]).optional(),
  campaignId: z.uuid().optional(),
  tag: z.string().max(40).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(36),
});

export async function listMedia(ctx: AuthContext, raw: unknown = {}) {
  const q = mediaListQuery.parse(raw ?? {});
  await authorizeAnywhere(ctx, "creatives.view");
  const scope = await companiesWithPermission(ctx, "creatives.view");
  const db = await getDb();
  const m = mediaLibrary;
  const conds: SQL[] = [eq(m.organizationId, ctx.organizationId), isNull(m.deletedAt)];
  if (scope !== "all") {
    if (!scope.length) return { items: [], total: 0, page: q.page, pageSize: q.pageSize };
    conds.push(inArray(m.companyId, scope));
  }
  // Latest live version of each item only.
  conds.push(sql`not exists (select 1 from media_library n where coalesce(n.root_id, n.id) = coalesce(${m.rootId}, ${m.id}) and n.version_no > ${m.versionNo} and n.deleted_at is null)`);
  if (q.companyId) conds.push(eq(m.companyId, q.companyId));
  if (q.kind) conds.push(eq(m.kind, q.kind));
  if (q.source) conds.push(eq(m.source, q.source));
  if (q.campaignId) conds.push(eq(m.campaignId, q.campaignId));
  if (q.tag) conds.push(sql`${q.tag.toLowerCase()} = any(${m.tags})`);
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    conds.push(or(ilike(m.filename, like), ilike(m.title, like), sql`exists (select 1 from unnest(${m.tags}) t where t ilike ${like})`)!);
  }
  const usedBy = (status: string) =>
    sql`exists (select 1 from creative_assets ca join creative_variations cv on cv.id = ca.variation_id where ca.media_id = ${m.id} and cv.deleted_at is null and cv.approval_status = ${status})`;
  if (q.status === "published") conds.push(sql`exists (select 1 from creative_assets ca join ad_creatives ac on ac.creative_variation_id = ca.variation_id where ca.media_id = ${m.id})`);
  else if (q.status === "unused") conds.push(sql`not exists (select 1 from creative_assets ca join creative_variations cv on cv.id = ca.variation_id where ca.media_id = ${m.id} and cv.deleted_at is null)`);
  else if (q.status) conds.push(usedBy(q.status));

  const where = and(...conds);
  const [rows, [count]] = await Promise.all([
    db
      .select({ media: m, companyName: companies.name })
      .from(m)
      .innerJoin(companies, eq(companies.id, m.companyId))
      .where(where)
      .orderBy(desc(m.createdAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    db.select({ n: sql<number>`count(*)::int` }).from(m).where(where),
  ]);
  return { items: rows.map((r) => ({ ...toDTO(r.media), companyName: r.companyName })), total: count?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

function toDTO(m: Media) {
  const { storageKey: _k, ...rest } = m;
  return rest;
}

async function loadMedia(ctx: AuthContext, id: string, permission: "creatives.view" | "media.manage" = "creatives.view") {
  const db = await getDb();
  const [row] = await db.select().from(mediaLibrary).where(and(eq(mediaLibrary.id, id), eq(mediaLibrary.organizationId, ctx.organizationId), isNull(mediaLibrary.deletedAt)));
  const access = await getAccess(ctx);
  if (!row || !(access.accessAll || access.memberCompanyIds.has(row.companyId))) throw notFound("Media");
  if (!can(access, permission, row.companyId)) {
    if (!can(access, "creatives.view", row.companyId)) throw notFound("Media");
    throw forbidden();
  }
  return row;
}

export async function getMedia(ctx: AuthContext, id: string) {
  const row = await loadMedia(ctx, id);
  const db = await getDb();
  const rootId = row.rootId ?? row.id;
  const [versions, usage, [uploader], [company]] = await Promise.all([
    db
      .select({ id: mediaLibrary.id, versionNo: mediaLibrary.versionNo, filename: mediaLibrary.filename, sizeBytes: mediaLibrary.sizeBytes, width: mediaLibrary.width, height: mediaLibrary.height, createdAt: mediaLibrary.createdAt })
      .from(mediaLibrary)
      .where(and(or(eq(mediaLibrary.id, rootId), eq(mediaLibrary.rootId, rootId)), isNull(mediaLibrary.deletedAt)))
      .orderBy(desc(mediaLibrary.versionNo)),
    db
      .selectDistinct({ id: creativeVariations.id, title: creativeVariations.title, approvalStatus: creativeVariations.approvalStatus, requestId: creativeVariations.requestId })
      .from(creativeAssets)
      .innerJoin(creativeVariations, eq(creativeVariations.id, creativeAssets.variationId))
      .where(and(eq(creativeAssets.mediaId, row.id), isNull(creativeVariations.deletedAt))),
    row.uploadedBy ? db.select({ name: users.name }).from(users).where(eq(users.id, row.uploadedBy)) : Promise.resolve([]),
    db.select({ name: companies.name }).from(companies).where(eq(companies.id, row.companyId)),
  ]);
  return { ...toDTO(row), companyName: company?.name ?? null, uploadedByName: uploader?.name ?? null, versions, usedBy: usage };
}

export async function getMediaFile(ctx: AuthContext, id: string) {
  const row = await loadMedia(ctx, id);
  const data = await storage().get(row.storageKey);
  if (!data) throw notFound("Media file");
  return { data, mimeType: row.mimeType, filename: row.filename };
}

// ── Mutations ────────────────────────────────────────────────────────────────

export const uploadMetaSchema = z.object({
  companyId: z.uuid(),
  title: z.string().trim().max(200).optional(),
  tags: tagsSchema.optional().default([]),
  campaignId: z.uuid().optional(),
});

export async function uploadMedia(ctx: AuthContext, rawMeta: unknown, file: File | null) {
  const meta = uploadMetaSchema.parse(rawMeta);
  await authorizeCompany(ctx, "media.manage", meta.companyId);
  await assertCampaign(ctx, meta.campaignId, meta.companyId);
  const up = await readMediaUpload(file);
  const row = await storeMedia({
    organizationId: ctx.organizationId,
    companyId: meta.companyId,
    buf: up.buf,
    mimeType: up.mimeType,
    kind: up.kind,
    source: "uploaded",
    filename: cleanFilename(file?.name, up.mimeType.split("/")[1]!),
    width: up.width,
    height: up.height,
    tags: meta.tags,
    title: meta.title ?? null,
    campaignId: meta.campaignId ?? null,
    uploadedBy: ctx.userId,
  });
  await recordAudit(ctx, { action: "media.upload", entityType: "media", entityId: row.id, companyId: row.companyId, newValue: { filename: row.filename, kind: row.kind, sizeBytes: row.sizeBytes } });
  return toDTO(row);
}

/** Upload a new version of an existing item (same kind). Earlier versions stay available. */
export async function uploadMediaVersion(ctx: AuthContext, id: string, file: File | null) {
  const current = await loadMedia(ctx, id, "media.manage");
  const up = await readMediaUpload(file);
  if (up.kind !== current.kind) throw badRequest(`A new version must also be a ${current.kind}.`);
  const db = await getDb();
  const rootId = current.rootId ?? current.id;
  const [max] = await db.select({ v: sql<number>`max(${mediaLibrary.versionNo})::int` }).from(mediaLibrary).where(or(eq(mediaLibrary.id, rootId), eq(mediaLibrary.rootId, rootId)));
  const row = await storeMedia({
    organizationId: ctx.organizationId,
    companyId: current.companyId,
    buf: up.buf,
    mimeType: up.mimeType,
    kind: up.kind,
    source: "uploaded",
    filename: cleanFilename(file?.name, up.mimeType.split("/")[1]!),
    width: up.width,
    height: up.height,
    tags: current.tags,
    title: current.title,
    notes: current.notes,
    campaignId: current.campaignId,
    uploadedBy: ctx.userId,
    rootId,
    versionNo: (max?.v ?? current.versionNo) + 1,
  });
  await recordAudit(ctx, { action: "media.version", entityType: "media", entityId: row.id, companyId: row.companyId, newValue: { rootId, versionNo: row.versionNo } });
  return toDTO(row);
}

export const mediaPatchSchema = z
  .object({
    filename: filenameSchema,
    title: z.string().trim().max(200).nullable(),
    notes: z.string().trim().max(2000).nullable(),
    tags: tagsSchema,
    campaignId: z.uuid().nullable(),
  })
  .partial();

export async function updateMedia(ctx: AuthContext, id: string, raw: unknown) {
  const patch = mediaPatchSchema.parse(raw);
  const current = await loadMedia(ctx, id, "media.manage");
  if (patch.campaignId) await assertCampaign(ctx, patch.campaignId, current.companyId);
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (!keys.length) return toDTO(current);
  const db = await getDb();
  const [row] = await db.update(mediaLibrary).set(patch).where(eq(mediaLibrary.id, id)).returning();
  const prev = Object.fromEntries(keys.map((k) => [k, current[k]]));
  await recordAudit(ctx, { action: "media.update", entityType: "media", entityId: id, companyId: current.companyId, previousValue: prev, newValue: patch });
  return toDTO(row!);
}

/** Soft delete. Refused while a (non-deleted) creative uses the file, so creatives never lose their images. */
export async function deleteMedia(ctx: AuthContext, id: string) {
  const current = await loadMedia(ctx, id, "media.manage");
  const db = await getDb();
  const [used] = await db
    .select({ title: creativeVariations.title })
    .from(creativeAssets)
    .innerJoin(creativeVariations, eq(creativeVariations.id, creativeAssets.variationId))
    .where(and(eq(creativeAssets.mediaId, id), isNull(creativeVariations.deletedAt)))
    .limit(1);
  if (used) throw conflict(`This file is used by the creative "${used.title}". Remove it from the creative (or delete the creative) first.`);
  await db.update(mediaLibrary).set({ deletedAt: new Date() }).where(eq(mediaLibrary.id, id));
  await recordAudit(ctx, { action: "media.delete", entityType: "media", entityId: id, companyId: current.companyId, previousValue: { filename: current.filename } });
}

/** Distinct tags in visible companies (for the filter dropdown). */
export async function listMediaTags(ctx: AuthContext) {
  const scope = await companiesWithPermission(ctx, "creatives.view");
  if (scope !== "all" && !scope.length) return [];
  const db = await getDb();
  const rows = await db.execute(sql`
    select distinct t as tag from media_library m, unnest(m.tags) t
     where m.organization_id = ${ctx.organizationId} and m.deleted_at is null
       ${scope === "all" ? sql`` : sql`and m.company_id in (${sql.join(scope.map((s) => sql`${s}`), sql`, `)})`}
     order by 1 limit 200`);
  const list = Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] }).rows ?? []);
  return (list as { tag: string }[]).map((r) => r.tag);
}
