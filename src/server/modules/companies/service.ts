import "server-only";
import { and, asc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { companies, companyBrandGuidelines, companyMembers, users } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorize, authorizeAnywhere, authorizeCompany, can, getAccess } from "@/server/modules/rbac/access";
import { diff, recordAudit } from "@/server/modules/audit/service";
import {
  brandInputSchema,
  companyInputSchema,
  companyListQuerySchema,
  companyUpdateSchema,
} from "@/lib/validation/company";
import { slugify } from "@/lib/utils";
import { conflict, forbidden } from "@/server/http/errors";
import { objectKey, readImageUpload, storage } from "@/server/modules/storage";

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;

export type Company = typeof companies.$inferSelect;
export type Brand = typeof companyBrandGuidelines.$inferSelect;

/** Fields safe to return to any user who can view the company (internal storage key stripped). */
export function toCompanyDTO(c: Company) {
  const { logoKey, ...rest } = c;
  return {
    ...rest,
    logoUrl: logoKey ? `/api/companies/${c.id}/logo?v=${encodeURIComponent(c.updatedAt.getTime())}` : null,
  };
}

const META_ID_FIELDS = ["metaAdAccountId", "facebookPageId", "instagramAccountId"] as const;

/**
 * Meta ids on a company profile drive auto-linking of discovered ad accounts / Pages / Instagram
 * accounts to that company, so setting or changing them requires org-wide meta.connect (otherwise a
 * company-level manager could pull an unlinked org ad account into their company).
 */
async function assertCanSetMetaIds(ctx: AuthContext, data: Record<string, unknown>, existing?: Company) {
  const touched = META_ID_FIELDS.filter((k) => k in data && (data[k] ?? null) !== ((existing?.[k] as string | null | undefined) ?? null));
  if (!touched.length) return;
  const access = await getAccess(ctx);
  if (!can(access, "meta.connect")) throw forbidden("Only users who can manage Meta integrations can change a company's Meta ad account, Page or Instagram ids.");
}
export type CompanyDTO = ReturnType<typeof toCompanyDTO>;

/**
 * PATCH semantics: keep only keys the client actually sent. (Schema transforms/defaults would
 * otherwise turn omitted fields into null/[] and silently wipe data.)
 */
export function onlyProvided<T extends Record<string, unknown>>(parsed: T, raw: unknown): Partial<T> {
  const keys = raw && typeof raw === "object" ? Object.keys(raw) : [];
  const out: Partial<T> = {};
  for (const k of keys) if (k in parsed) (out as Record<string, unknown>)[k] = parsed[k];
  return out;
}

async function uniqueSlug(organizationId: string, name: string, excludeId?: string) {
  const db = await getDb();
  const base = slugify(name) || "company";
  const rows = await db
    .select({ slug: companies.slug, id: companies.id })
    .from(companies)
    .where(and(eq(companies.organizationId, organizationId), ilike(companies.slug, `${base}%`)));
  const taken = new Set(rows.filter((r) => r.id !== excludeId).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  return `${base}-${Date.now()}`;
}

export async function listCompanies(ctx: AuthContext, rawQuery: z.input<typeof companyListQuerySchema> = {}) {
  const q = companyListQuerySchema.parse(rawQuery);
  const access = await authorizeAnywhere(ctx, "companies.view");
  const db = await getDb();
  const conds: SQL[] = [eq(companies.organizationId, ctx.organizationId), isNull(companies.deletedAt)];
  if (!access.accessAll) {
    const ids = [...access.memberCompanyIds];
    if (ids.length === 0) return { items: [], total: 0, page: q.page, pageSize: q.pageSize };
    conds.push(inArray(companies.id, ids));
  }
  if (q.status !== "all") conds.push(eq(companies.status, q.status));
  if (q.q) {
    const like = `%${q.q.replace(/[%_\\]/g, "\\$&")}%`;
    conds.push(or(ilike(companies.name, like), ilike(companies.dbaName, like), ilike(companies.industry, like))!);
  }
  const where = and(...conds);
  const memberCount = db
    .select({ companyId: companyMembers.companyId, n: sql<number>`count(*)::int`.as("n") })
    .from(companyMembers)
    .groupBy(companyMembers.companyId)
    .as("mc");
  const [rows, [{ total } = { total: 0 }]] = await Promise.all([
    db
      .select({ company: companies, brandColor: companyBrandGuidelines.primaryColor, memberCount: memberCount.n })
      .from(companies)
      .leftJoin(companyBrandGuidelines, eq(companyBrandGuidelines.companyId, companies.id))
      .leftJoin(memberCount, eq(memberCount.companyId, companies.id))
      .where(where)
      .orderBy(asc(companies.name))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    db.select({ total: sql<number>`count(*)::int` }).from(companies).where(where),
  ]);
  return {
    items: rows.map((r) => ({
      ...toCompanyDTO(r.company),
      brandColor: r.brandColor,
      memberCount: r.memberCount ?? 0,
    })),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** Lightweight list for selectors (company switcher, filters). */
export async function listCompanyOptions(ctx: AuthContext) {
  const access = await getAccess(ctx);
  const db = await getDb();
  const conds: SQL[] = [eq(companies.organizationId, ctx.organizationId), isNull(companies.deletedAt)];
  if (!access.accessAll) {
    const ids = [...access.memberCompanyIds];
    if (ids.length === 0) return [];
    conds.push(inArray(companies.id, ids));
  }
  return db
    .select({ id: companies.id, name: companies.name, status: companies.status, color: companyBrandGuidelines.primaryColor })
    .from(companies)
    .leftJoin(companyBrandGuidelines, eq(companyBrandGuidelines.companyId, companies.id))
    .where(and(...conds))
    .orderBy(asc(companies.name));
}

export async function getCompany(ctx: AuthContext, id: string) {
  const company = await authorizeCompany(ctx, "companies.view", id);
  const db = await getDb();
  const [brand] = await db.select().from(companyBrandGuidelines).where(eq(companyBrandGuidelines.companyId, id));
  return { ...toCompanyDTO(company), brand: brand ?? null };
}

export async function createCompany(ctx: AuthContext, input: unknown) {
  const access = await authorize(ctx, "companies.manage");
  const data = companyInputSchema.parse(input);
  await assertCanSetMetaIds(ctx, data as Record<string, unknown>);
  const db = await getDb();
  const slug = await uniqueSlug(ctx.organizationId, data.name);
  const company = await db.transaction(async (tx) => {
    const [c] = await tx
      .insert(companies)
      .values({ ...data, organizationId: ctx.organizationId, slug, createdBy: ctx.userId })
      .returning();
    await tx.insert(companyBrandGuidelines).values({ organizationId: ctx.organizationId, companyId: c!.id });
    // Creators without org-wide access are auto-assigned so they don't lose sight of the company.
    if (!access.accessAll) {
      await tx
        .insert(companyMembers)
        .values({ organizationId: ctx.organizationId, companyId: c!.id, userId: ctx.userId, assignedBy: ctx.userId });
    }
    await recordAudit(ctx, { action: "company.create", entityType: "company", entityId: c!.id, companyId: c!.id, newValue: data }, tx);
    return c!;
  });
  ctx.access = undefined; // membership may have changed
  return toCompanyDTO(company);
}

export async function updateCompany(ctx: AuthContext, id: string, input: unknown) {
  const existing = await authorizeCompany(ctx, "companies.manage", id);
  const data = onlyProvided(companyUpdateSchema.parse(input), input);
  const changes = diff(existing as unknown as Record<string, unknown>, data as Record<string, unknown>);
  if (!changes.changed) return toCompanyDTO(existing);
  await assertCanSetMetaIds(ctx, data as Record<string, unknown>, existing);
  const db = await getDb();
  const patch: Partial<Company> = { ...(data as Partial<Company>) };
  if (data.name && data.name !== existing.name) patch.slug = await uniqueSlug(ctx.organizationId, data.name, id);
  const updated = await db.transaction(async (tx) => {
    const [c] = await tx.update(companies).set(patch).where(eq(companies.id, id)).returning();
    await recordAudit(
      ctx,
      { action: "company.update", entityType: "company", entityId: id, companyId: id, previousValue: changes.prev, newValue: changes.next },
      tx,
    );
    return c!;
  });
  return toCompanyDTO(updated);
}

export async function setCompanyStatus(ctx: AuthContext, id: string, status: "active" | "inactive") {
  const existing = await authorizeCompany(ctx, "companies.manage", id);
  if (existing.status === status) return toCompanyDTO(existing);
  const db = await getDb();
  const [c] = await db.update(companies).set({ status }).where(eq(companies.id, id)).returning();
  await recordAudit(ctx, {
    action: status === "inactive" ? "company.deactivate" : "company.activate",
    entityType: "company",
    entityId: id,
    companyId: id,
    previousValue: { status: existing.status },
    newValue: { status },
  });
  return toCompanyDTO(c!);
}

/**
 * Soft delete: the row is retained (deleted_at set) for audit/recovery and hidden everywhere.
 * Requires typing the company name as confirmation (checked by caller-provided value).
 */
export async function deleteCompany(ctx: AuthContext, id: string, confirmName: string) {
  const existing = await authorizeCompany(ctx, "companies.manage", id);
  if (confirmName.trim() !== existing.name) throw conflict("Confirmation name does not match the company name");
  const db = await getDb();
  await db.transaction(async (tx) => {
    // Free the slug so a new company can reuse the name.
    await tx
      .update(companies)
      .set({ deletedAt: new Date(), status: "inactive", slug: `${existing.slug}-deleted-${Date.now()}` })
      .where(eq(companies.id, id));
    await recordAudit(ctx, { action: "company.delete", entityType: "company", entityId: id, companyId: id, previousValue: { name: existing.name } }, tx);
  });
}

export async function upsertBrand(ctx: AuthContext, companyId: string, input: unknown) {
  await authorizeCompany(ctx, "companies.manage", companyId);
  const data = brandInputSchema.parse(input);
  const db = await getDb();
  const [before] = await db.select().from(companyBrandGuidelines).where(eq(companyBrandGuidelines.companyId, companyId));
  const changes = diff((before ?? {}) as Record<string, unknown>, data as Record<string, unknown>);
  const [brand] = await db
    .insert(companyBrandGuidelines)
    .values({ ...data, companyId, organizationId: ctx.organizationId, updatedBy: ctx.userId })
    .onConflictDoUpdate({ target: companyBrandGuidelines.companyId, set: { ...data, updatedBy: ctx.userId, updatedAt: new Date() } })
    .returning();
  if (changes.changed) {
    await recordAudit(ctx, {
      action: "company.brand_update",
      entityType: "company",
      entityId: companyId,
      companyId,
      previousValue: changes.prev,
      newValue: changes.next,
    });
  }
  return brand!;
}

export async function uploadCompanyLogo(ctx: AuthContext, companyId: string, file: File | null) {
  const existing = await authorizeCompany(ctx, "companies.manage", companyId);
  const { buf, mime, ext } = await readImageUpload(file, LOGO_MAX_BYTES);
  const key = objectKey(`org/${ctx.organizationId}/company/${companyId}/logo`, ext);
  await storage().put(key, buf, mime);
  const db = await getDb();
  const [c] = await db.update(companies).set({ logoKey: key }).where(eq(companies.id, companyId)).returning();
  if (existing.logoKey) await storage().delete(existing.logoKey).catch(() => undefined);
  await recordAudit(ctx, { action: "company.logo_update", entityType: "company", entityId: companyId, companyId, newValue: { size: buf.length, mime } });
  return toCompanyDTO(c!);
}

export async function removeCompanyLogo(ctx: AuthContext, companyId: string) {
  const existing = await authorizeCompany(ctx, "companies.manage", companyId);
  if (!existing.logoKey) return toCompanyDTO(existing);
  const db = await getDb();
  const [c] = await db.update(companies).set({ logoKey: null }).where(eq(companies.id, companyId)).returning();
  await storage().delete(existing.logoKey).catch(() => undefined);
  await recordAudit(ctx, { action: "company.logo_remove", entityType: "company", entityId: companyId, companyId });
  return toCompanyDTO(c!);
}

export async function getCompanyLogo(ctx: AuthContext, companyId: string) {
  const company = await authorizeCompany(ctx, "companies.view", companyId);
  if (!company.logoKey) return null;
  const data = await storage().get(company.logoKey);
  return data ? { data, key: company.logoKey } : null;
}

/** Members of a company with their per-company roles. */
export async function listCompanyMembers(ctx: AuthContext, companyId: string) {
  await authorizeCompany(ctx, "companies.view", companyId);
  const db = await getDb();
  return db
    .select({
      membershipId: companyMembers.id,
      userId: users.id,
      name: users.name,
      email: users.email,
      status: users.status,
      isApprover: companyMembers.isApprover,
      assignedAt: companyMembers.createdAt,
    })
    .from(companyMembers)
    .innerJoin(users, eq(users.id, companyMembers.userId))
    .where(and(eq(companyMembers.companyId, companyId), isNull(users.deletedAt)))
    .orderBy(asc(users.name));
}
