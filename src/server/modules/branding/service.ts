import "server-only";
import { cache } from "react";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import sharp from "sharp";
import { getDb, type DbOrTx } from "@/server/db/client";
import { organizations } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorize } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { objectKey, readImageUpload, storage } from "@/server/modules/storage";
import { badRequest, notFound } from "@/server/http/errors";
import { DEFAULT_BRANDING, DEFAULT_LOGO_URL, type Branding } from "@/lib/branding";

/**
 * Organization branding (white-label): app name, company name, copyright text and logo.
 * Stored in `organizations.settings.branding`; editing needs `settings.manage` (Super Administrator by
 * default). Missing fields fall back to DEFAULT_BRANDING. Public pages (sign-in, browser tab) use the
 * installation's organization — this deployment model has one organization per installation.
 */

const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LOGO_MAX_PX = 512;

interface StoredBranding {
  appName?: string;
  companyName?: string;
  copyrightText?: string;
  logoKey?: string | null;
  logoVersion?: number;
}

const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    // No markup or control characters: these values are rendered as plain text everywhere.
    .refine((v) => !/[<>\u0000-\u001f\u007f]/.test(v), "Use plain text (no < > or control characters)");

export const brandingSchema = z.object({
  appName: text(2, 60),
  companyName: text(2, 80),
  copyrightText: text(0, 200),
});

function stored(settings: Record<string, unknown> | null | undefined): StoredBranding {
  const b = settings?.branding;
  return b && typeof b === "object" ? (b as StoredBranding) : {};
}

function toBranding(s: StoredBranding): Branding {
  const hasCustomLogo = Boolean(s.logoKey);
  return {
    appName: s.appName || DEFAULT_BRANDING.appName,
    companyName: s.companyName || DEFAULT_BRANDING.companyName,
    copyrightText: s.copyrightText ?? DEFAULT_BRANDING.copyrightText,
    logoUrl: hasCustomLogo ? `/api/branding/logo?v=${s.logoVersion ?? 0}` : DEFAULT_LOGO_URL,
    hasCustomLogo,
  };
}

async function loadOrg(organizationId?: string, conn?: DbOrTx) {
  const db = conn ?? (await getDb());
  const q = db.select({ id: organizations.id, settings: organizations.settings }).from(organizations);
  const [row] = organizationId ? await q.where(eq(organizations.id, organizationId)) : await q.orderBy(asc(organizations.createdAt)).limit(1);
  return row ?? null;
}

/**
 * Branding for an organization (defaults when none is set). Pass the caller's transaction when inside
 * one (e.g. emails queued in a transaction), so the read doesn't wait on a second connection.
 */
export async function getBranding(organizationId: string, db?: DbOrTx): Promise<Branding> {
  const org = await loadOrg(organizationId, db);
  return toBranding(stored(org?.settings));
}

/** Branding for public pages (before sign-in): the installation's organization, or the defaults before setup. */
export const getInstallationBranding = cache(async (): Promise<Branding> => {
  try {
    const org = await loadOrg();
    return toBranding(stored(org?.settings));
  } catch {
    return DEFAULT_BRANDING;
  }
});

async function saveStored(ctx: AuthContext, patch: Partial<StoredBranding>) {
  const org = await loadOrg(ctx.organizationId);
  if (!org) throw notFound("Organization");
  const current = stored(org.settings);
  const next = { ...current, ...patch };
  const db = await getDb();
  await db
    .update(organizations)
    .set({ settings: { ...(org.settings ?? {}), branding: next } })
    .where(eq(organizations.id, ctx.organizationId));
  return { current, next };
}

export async function updateBranding(ctx: AuthContext, raw: unknown) {
  await authorize(ctx, "settings.manage");
  const data = brandingSchema.parse(raw);
  const { current, next } = await saveStored(ctx, data);
  await recordAudit(ctx, {
    action: "branding.update",
    entityType: "organization",
    entityId: ctx.organizationId,
    previousValue: { appName: current.appName ?? null, companyName: current.companyName ?? null, copyrightText: current.copyrightText ?? null },
    newValue: data,
  });
  return toBranding(next);
}

/** Upload a new logo: type checked from the bytes, decoded and re-encoded (metadata stripped), max 512 px. */
export async function uploadBrandingLogo(ctx: AuthContext, file: File | null) {
  await authorize(ctx, "settings.manage");
  const { buf } = await readImageUpload(file, LOGO_MAX_BYTES);
  let png: Buffer;
  try {
    png = await sharp(buf, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize(LOGO_MAX_PX, LOGO_MAX_PX, { fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
  } catch {
    throw badRequest("That image couldn't be read. Use a PNG, JPEG or WebP file.");
  }
  const key = objectKey(`org/${ctx.organizationId}/branding/logo`, "png");
  await storage().put(key, png, "image/png");
  const { current, next } = await saveStored(ctx, { logoKey: key, logoVersion: (Date.now() % 1e9) });
  if (current.logoKey && current.logoKey !== key) await storage().delete(current.logoKey).catch(() => undefined);
  await recordAudit(ctx, { action: "branding.logo_update", entityType: "organization", entityId: ctx.organizationId, newValue: { size: png.length } });
  return toBranding(next);
}

/** Back to the default logo. */
export async function removeBrandingLogo(ctx: AuthContext) {
  await authorize(ctx, "settings.manage");
  const { current, next } = await saveStored(ctx, { logoKey: null });
  if (current.logoKey) await storage().delete(current.logoKey).catch(() => undefined);
  await recordAudit(ctx, { action: "branding.logo_remove", entityType: "organization", entityId: ctx.organizationId });
  return toBranding(next);
}

/** Bytes of the installation's custom logo (public: shown on the sign-in page and as the browser icon). */
export async function getInstallationLogo(): Promise<Buffer | null> {
  const org = await loadOrg();
  const key = stored(org?.settings).logoKey;
  return key ? storage().get(key) : null;
}
