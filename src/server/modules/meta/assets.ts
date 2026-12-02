import "server-only";
import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import {
  adSets,
  ads,
  campaigns,
  companies,
  facebookPages,
  instagramAccounts,
  metaAdAccounts,
  metaBusinessAccounts,
  metaConnections,
  reportingSnapshots,
  adCreatives,
} from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorize, authorizeCompany, can, companiesWithAllPermissions, companiesWithPermission, getAccess } from "@/server/modules/rbac/access";
import type { PermissionKey } from "@/server/modules/rbac/permissions";
import { recordAudit } from "@/server/modules/audit/service";
import { forbidden, notFound } from "@/server/http/errors";
import { clientFor, loadConnection, toAppError } from "./connections";
import { minor, toActId } from "./client";

export type AdAccount = typeof metaAdAccounts.$inferSelect;

/**
 * Ad-account authorization. Linked accounts inherit their company's access rules; unlinked accounts
 * are visible only to users with organization-wide company access. Out-of-scope → 404.
 */
export async function authorizeAdAccount(ctx: AuthContext, permission: PermissionKey, adAccountId: string): Promise<AdAccount> {
  const db = await getDb();
  const p = await getAccess(ctx);
  const [acct] = await db.select().from(metaAdAccounts).where(and(eq(metaAdAccounts.id, adAccountId), eq(metaAdAccounts.organizationId, ctx.organizationId)));
  if (!acct) throw notFound("Ad account");
  if (acct.companyId) {
    if (!p.accessAll && !p.memberCompanyIds.has(acct.companyId)) throw notFound("Ad account");
    if (!can(p, permission, acct.companyId)) throw forbidden();
  } else {
    if (!p.accessAll) throw notFound("Ad account");
    if (!can(p, permission)) throw forbidden();
  }
  return acct;
}

/**
 * SQL condition restricting company-scoped rows to companies where the caller holds every permission in
 * `permissions` (not mere membership). Unlinked rows (company NULL) only appear with org-wide access.
 */
export async function permissionScope(ctx: AuthContext, col: typeof metaAdAccounts.companyId | typeof campaigns.companyId, permissions: PermissionKey[]): Promise<SQL> {
  const s = await companiesWithAllPermissions(ctx, permissions);
  if (s === "all") return sql`true`;
  return s.length ? inArray(col, s) : sql`false`;
}

/** SQL condition restricting ad-account-scoped tables to what the caller can see. */
export async function adAccountScope(ctx: AuthContext, col: typeof metaAdAccounts.companyId | typeof campaigns.companyId): Promise<SQL> {
  const p = await getAccess(ctx);
  if (p.accessAll) return sql`true`;
  const ids = [...p.memberCompanyIds];
  return ids.length ? inArray(col, ids) : sql`false`;
}

// ── Discovery ────────────────────────────────────────────────────────────────

interface GraphAdAccount {
  id: string;
  account_id?: string;
  name?: string;
  currency?: string;
  timezone_name?: string;
  account_status?: number;
  disable_reason?: number;
  amount_spent?: string;
  business?: { id: string; name?: string };
  capabilities?: string[];
}
interface GraphPage {
  id: string;
  name: string;
  category?: string;
  tasks?: string[];
  picture?: { data?: { url?: string } };
  instagram_business_account?: { id: string; username?: string };
}

/**
 * Pull businesses, ad accounts, pages and Instagram accounts visible to a connection, then auto-link
 * assets to companies whose profile already records the matching Meta id.
 */
export async function discoverAssets(ctx: AuthContext, connectionId: string) {
  await authorize(ctx, "meta.connect");
  const conn = await loadConnection(ctx.organizationId, connectionId);
  const client = await clientFor(conn);
  let businesses: { id: string; name: string; verification_status?: string }[] = [];
  let accounts: GraphAdAccount[] = [];
  let pages: GraphPage[] = [];
  const warnings: string[] = [];
  try {
    accounts = (
      await client.paginate<GraphAdAccount>("me/adaccounts", {
        fields: "id,account_id,name,currency,timezone_name,account_status,disable_reason,amount_spent,business{id,name},capabilities",
      })
    ).items;
    pages = (await client.paginate<GraphPage>("me/accounts", { fields: "id,name,category,tasks,picture{url},instagram_business_account{id,username}" })).items;
    try {
      businesses = (await client.paginate<{ id: string; name: string; verification_status?: string }>("me/businesses", { fields: "id,name,verification_status" })).items;
    } catch (e) {
      // business_management may be missing — not fatal for ad management.
      warnings.push(`Businesses not listed: ${e instanceof Error ? e.message : "error"}`);
    }
  } catch (e) {
    const db = await getDb();
    await db.update(metaConnections).set({ lastError: e instanceof Error ? e.message : "sync failed" }).where(eq(metaConnections.id, conn.id));
    return toAppError(e, conn.id);
  }

  const db = await getDb();
  const org = ctx.organizationId;
  await db.transaction(async (tx) => {
    for (const b of businesses) {
      await tx
        .insert(metaBusinessAccounts)
        .values({ organizationId: org, connectionId: conn.id, metaBusinessId: b.id, name: b.name, verificationStatus: b.verification_status ?? null })
        .onConflictDoUpdate({
          target: [metaBusinessAccounts.organizationId, metaBusinessAccounts.metaBusinessId],
          set: { connectionId: conn.id, name: b.name, verificationStatus: b.verification_status ?? null },
        });
    }
    for (const a of accounts) {
      const v = {
        organizationId: org,
        connectionId: conn.id,
        actId: toActId(a.id),
        name: a.name ?? a.id,
        metaBusinessId: a.business?.id ?? null,
        currency: a.currency ?? null,
        timezoneName: a.timezone_name ?? null,
        accountStatus: a.account_status ?? null,
        disableReason: a.disable_reason ?? null,
        amountSpent: minor(a.amount_spent),
        capabilities: a.capabilities ?? [],
        lastError: null,
      };
      const { organizationId: _o, actId: _a, ...update } = v;
      await tx.insert(metaAdAccounts).values(v).onConflictDoUpdate({ target: [metaAdAccounts.organizationId, metaAdAccounts.actId], set: update });
    }
    for (const p of pages) {
      const v = {
        organizationId: org,
        connectionId: conn.id,
        pageId: p.id,
        name: p.name,
        category: p.category ?? null,
        tasks: p.tasks ?? [],
        pictureUrl: p.picture?.data?.url ?? null,
      };
      await tx
        .insert(facebookPages)
        .values(v)
        .onConflictDoUpdate({ target: [facebookPages.organizationId, facebookPages.pageId], set: { connectionId: conn.id, name: v.name, category: v.category, tasks: v.tasks, pictureUrl: v.pictureUrl } });
      if (p.instagram_business_account) {
        const ig = p.instagram_business_account;
        await tx
          .insert(instagramAccounts)
          .values({ organizationId: org, connectionId: conn.id, igUserId: ig.id, username: ig.username ?? null, pageId: p.id })
          .onConflictDoUpdate({ target: [instagramAccounts.organizationId, instagramAccounts.igUserId], set: { connectionId: conn.id, username: ig.username ?? null, pageId: p.id } });
      }
    }
    await tx.update(metaConnections).set({ lastSyncedAt: new Date(), lastError: warnings.join("; ") || null }).where(eq(metaConnections.id, conn.id));
  });
  const autoLinked = await autoLinkByCompanyIds(org);
  await recordAudit(ctx, {
    action: "meta.discover_assets",
    entityType: "meta_connection",
    entityId: conn.id,
    newValue: { adAccounts: accounts.length, pages: pages.length, businesses: businesses.length, autoLinked },
  });
  return { adAccounts: accounts.length, pages: pages.length, instagramAccounts: pages.filter((p) => p.instagram_business_account).length, businesses: businesses.length, autoLinked, warnings };
}

/** Link unlinked assets to the company whose profile records the same Meta id. */
async function autoLinkByCompanyIds(organizationId: string) {
  const db = await getDb();
  const cos = await db
    .select({ id: companies.id, act: companies.metaAdAccountId, page: companies.facebookPageId, ig: companies.instagramAccountId })
    .from(companies)
    .where(and(eq(companies.organizationId, organizationId), isNull(companies.deletedAt)));
  let n = 0;
  for (const c of cos) {
    if (c.act) {
      const r = await db
        .update(metaAdAccounts)
        .set({ companyId: c.id })
        .where(and(eq(metaAdAccounts.organizationId, organizationId), eq(metaAdAccounts.actId, toActId(c.act)), isNull(metaAdAccounts.companyId)))
        .returning({ id: metaAdAccounts.id });
      for (const a of r) await propagateCompany(organizationId, a.id, c.id);
      n += r.length;
    }
    if (c.page) {
      n += (await db.update(facebookPages).set({ companyId: c.id }).where(and(eq(facebookPages.organizationId, organizationId), eq(facebookPages.pageId, c.page), isNull(facebookPages.companyId))).returning({ id: facebookPages.id })).length;
    }
    if (c.ig) {
      n += (await db.update(instagramAccounts).set({ companyId: c.id }).where(and(eq(instagramAccounts.organizationId, organizationId), eq(instagramAccounts.igUserId, c.ig), isNull(instagramAccounts.companyId))).returning({ id: instagramAccounts.id })).length;
    }
  }
  return n;
}

/** Keep denormalised company_id on mirrored objects in step with the ad account's link. */
async function propagateCompany(organizationId: string, adAccountId: string, companyId: string | null) {
  const db = await getDb();
  for (const t of [campaigns, adSets, ads, adCreatives, reportingSnapshots] as const) {
    await db.update(t).set({ companyId }).where(and(eq(t.organizationId, organizationId), eq(t.adAccountId, adAccountId)));
  }
}

// ── Linking ──────────────────────────────────────────────────────────────────

export const linkSchema = z.object({
  assetType: z.enum(["ad_account", "page", "instagram"]),
  assetId: z.uuid(),
  companyId: z.uuid().nullable(),
});

export async function linkAsset(ctx: AuthContext, raw: unknown) {
  await authorize(ctx, "meta.connect");
  const data = linkSchema.parse(raw);
  if (data.companyId) await authorizeCompany(ctx, "companies.view", data.companyId);
  const db = await getDb();
  const table = data.assetType === "ad_account" ? metaAdAccounts : data.assetType === "page" ? facebookPages : instagramAccounts;
  const [row] = await db
    .update(table)
    .set({ companyId: data.companyId })
    .where(and(eq(table.id, data.assetId), eq(table.organizationId, ctx.organizationId)))
    .returning({ id: table.id });
  if (!row) throw notFound("Meta asset");
  if (data.assetType === "ad_account") await propagateCompany(ctx.organizationId, data.assetId, data.companyId);
  await recordAudit(ctx, {
    action: data.companyId ? "meta.asset_link" : "meta.asset_unlink",
    entityType: data.assetType,
    entityId: data.assetId,
    companyId: data.companyId,
    newValue: { companyId: data.companyId },
  });
  return { ok: true };
}

// ── Listing ──────────────────────────────────────────────────────────────────

export async function listAdAccounts(ctx: AuthContext, filter: { companyId?: string } = {}) {
  const p = await getAccess(ctx);
  if (!p.orgPermissions.has("meta.view") && ![...p.companyPermissions.values()].some((s) => s.has("meta.view"))) throw forbidden();
  const db = await getDb();
  const conds: SQL[] = [eq(metaAdAccounts.organizationId, ctx.organizationId), await adAccountScope(ctx, metaAdAccounts.companyId)];
  if (filter.companyId) conds.push(eq(metaAdAccounts.companyId, filter.companyId));
  const rows = await db
    .select({ account: metaAdAccounts, companyName: companies.name, connectionStatus: metaConnections.status, connectionName: metaConnections.metaUserName })
    .from(metaAdAccounts)
    .innerJoin(metaConnections, eq(metaConnections.id, metaAdAccounts.connectionId))
    .leftJoin(companies, eq(companies.id, metaAdAccounts.companyId))
    .where(and(...conds))
    .orderBy(asc(metaAdAccounts.name));
  return rows
    .filter((r) => r.account.companyId ? can(p, "meta.view", r.account.companyId) : can(p, "meta.view"))
    .map((r) => ({ ...r.account, companyName: r.companyName, connectionStatus: r.connectionStatus, connectionName: r.connectionName }));
}

export async function listPagesAndInstagram(ctx: AuthContext, filter: { companyId?: string } = {}) {
  // Pages/IG accounts of companies where the caller can view Meta assets or create ads there.
  const [mv, cc] = await Promise.all([companiesWithPermission(ctx, "meta.view"), companiesWithPermission(ctx, "campaigns.create")]);
  if (mv !== "all" && cc !== "all" && mv.length + cc.length === 0) throw forbidden();
  const allowed: "all" | string[] = mv === "all" || cc === "all" ? "all" : [...new Set([...mv, ...cc])];
  const db = await getDb();
  const scopeFor = (col: typeof facebookPages.companyId | typeof instagramAccounts.companyId): SQL =>
    allowed === "all" ? sql`true` : allowed.length ? inArray(col, allowed) : sql`false`;
  const pageConds: SQL[] = [eq(facebookPages.organizationId, ctx.organizationId), scopeFor(facebookPages.companyId)];
  const igConds: SQL[] = [eq(instagramAccounts.organizationId, ctx.organizationId), scopeFor(instagramAccounts.companyId)];
  if (filter.companyId) {
    pageConds.push(eq(facebookPages.companyId, filter.companyId));
    igConds.push(eq(instagramAccounts.companyId, filter.companyId));
  }
  const [pages, igs] = await Promise.all([
    db.select({ page: facebookPages, companyName: companies.name }).from(facebookPages).leftJoin(companies, eq(companies.id, facebookPages.companyId)).where(and(...pageConds)).orderBy(asc(facebookPages.name)),
    db.select({ ig: instagramAccounts, companyName: companies.name }).from(instagramAccounts).leftJoin(companies, eq(companies.id, instagramAccounts.companyId)).where(and(...igConds)).orderBy(asc(instagramAccounts.username)),
  ]);
  return {
    pages: pages.map((r) => ({ ...r.page, companyName: r.companyName })),
    instagramAccounts: igs.map((r) => ({ ...r.ig, companyName: r.companyName })),
  };
}
