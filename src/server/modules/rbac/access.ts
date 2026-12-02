import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/server/db/client";
import { companies, companyMembers, rolePermissions, userRoles } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { forbidden, notFound } from "@/server/http/errors";
import { ORG_LEVEL_PERMISSIONS, type PermissionKey } from "./permissions";

export interface AccessProfile {
  /** Permissions from org-wide role assignments. */
  orgPermissions: Set<PermissionKey>;
  /** Permissions from company-scoped role assignments, keyed by company id. */
  companyPermissions: Map<string, Set<PermissionKey>>;
  /** Companies the user is an assigned member of. */
  memberCompanyIds: Set<string>;
  /** True when the user may access every company (companies.access_all). */
  accessAll: boolean;
}

export async function loadAccessProfile(db: DbOrTx, userId: string): Promise<AccessProfile> {
  const [grants, memberships] = await Promise.all([
    db
      .select({ companyId: userRoles.companyId, permissionKey: rolePermissions.permissionKey })
      .from(userRoles)
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
      .where(eq(userRoles.userId, userId)),
    db
      .select({ companyId: companyMembers.companyId })
      .from(companyMembers)
      .innerJoin(companies, eq(companies.id, companyMembers.companyId))
      .where(and(eq(companyMembers.userId, userId), isNull(companies.deletedAt))),
  ]);

  const orgPermissions = new Set<PermissionKey>();
  const companyPermissions = new Map<string, Set<PermissionKey>>();
  for (const g of grants) {
    const key = g.permissionKey as PermissionKey;
    if (g.companyId === null) orgPermissions.add(key);
    else if (!ORG_LEVEL_PERMISSIONS.includes(key)) {
      let set = companyPermissions.get(g.companyId);
      if (!set) companyPermissions.set(g.companyId, (set = new Set()));
      set.add(key);
    }
  }
  return {
    orgPermissions,
    companyPermissions,
    memberCompanyIds: new Set(memberships.map((m) => m.companyId)),
    accessAll: orgPermissions.has("companies.access_all"),
  };
}

export function canAccessCompany(p: AccessProfile, companyId: string) {
  return p.accessAll || p.memberCompanyIds.has(companyId);
}

/**
 * Pure permission check.
 * - With companyId: user must be able to access the company, and hold the permission either org-wide
 *   or through a role scoped to that company.
 * - Without companyId: org-level check (org-wide grants only).
 */
export function can(p: AccessProfile, permission: PermissionKey, companyId?: string): boolean {
  if (!companyId) return p.orgPermissions.has(permission);
  if (!canAccessCompany(p, companyId)) return false;
  return p.orgPermissions.has(permission) || (p.companyPermissions.get(companyId)?.has(permission) ?? false);
}

/** True if the user holds the permission anywhere (org-wide or in at least one accessible company). */
export function canAnywhere(p: AccessProfile, permission: PermissionKey): boolean {
  if (p.orgPermissions.has(permission)) return true;
  for (const [cid, set] of p.companyPermissions) if (set.has(permission) && canAccessCompany(p, cid)) return true;
  return false;
}

/** Company ids the user can see, or "all". */
export function visibleCompanyScope(p: AccessProfile): "all" | string[] {
  return p.accessAll ? "all" : [...p.memberCompanyIds];
}

export async function getAccess(ctx: AuthContext): Promise<AccessProfile> {
  if (!ctx.access) ctx.access = await loadAccessProfile(await getDb(), ctx.userId);
  return ctx.access;
}

/** Throws 403 unless allowed. The single authorization choke point for all services. */
export async function authorize(ctx: AuthContext, permission: PermissionKey, companyId?: string) {
  const p = await getAccess(ctx);
  if (!can(p, permission, companyId)) throw forbidden();
  return p;
}

/** Like authorize() but passes if the permission is held in any company (used for list endpoints). */
export async function authorizeAnywhere(ctx: AuthContext, permission: PermissionKey) {
  const p = await getAccess(ctx);
  if (!canAnywhere(p, permission)) throw forbidden();
  return p;
}

/**
 * Loads a company that belongs to the caller's organization and that the caller can access,
 * then checks the permission. Returns 404 (not 403) for companies outside the user's scope so
 * that ids of other tenants' companies cannot be probed.
 */
export async function authorizeCompany(ctx: AuthContext, permission: PermissionKey, companyId: string) {
  const db = await getDb();
  const p = await getAccess(ctx);
  const [company] = await db
    .select()
    .from(companies)
    .where(
      and(eq(companies.id, companyId), eq(companies.organizationId, ctx.organizationId), isNull(companies.deletedAt)),
    );
  if (!company || !canAccessCompany(p, company.id)) throw notFound("Company");
  if (!can(p, permission, company.id)) throw forbidden();
  return company;
}

/** Companies where the user holds `permission` ("all" = every company in the org). Used to scope list queries. */
export async function companiesWithPermission(ctx: AuthContext, permission: PermissionKey): Promise<"all" | string[]> {
  const p = await getAccess(ctx);
  if (p.orgPermissions.has(permission)) return p.accessAll ? "all" : [...p.memberCompanyIds];
  return [...p.companyPermissions].filter(([cid, set]) => set.has(permission) && canAccessCompany(p, cid)).map(([cid]) => cid);
}

/** Companies where the user holds every one of `permissions` (intersection; "all" only if each is "all"). */
export async function companiesWithAllPermissions(ctx: AuthContext, permissions: PermissionKey[]): Promise<"all" | string[]> {
  let acc: "all" | string[] = "all";
  for (const perm of permissions) {
    const s = await companiesWithPermission(ctx, perm);
    if (s === "all") continue;
    acc = acc === "all" ? s : acc.filter((id) => s.includes(id));
  }
  return acc;
}

/** Restrict a list of company ids to those visible to the user (for filters coming from the client). */
export async function filterVisibleCompanyIds(ctx: AuthContext, ids: string[]) {
  const p = await getAccess(ctx);
  if (p.accessAll) {
    if (ids.length === 0) return [];
    const db = await getDb();
    const rows = await db
      .select({ id: companies.id })
      .from(companies)
      .where(and(inArray(companies.id, ids), eq(companies.organizationId, ctx.organizationId)));
    return rows.map((r) => r.id);
  }
  return ids.filter((id) => p.memberCompanyIds.has(id));
}
