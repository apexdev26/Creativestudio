import "server-only";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/server/db/client";
import { rolePermissions, roles, userRoles, users } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorize, type AccessProfile } from "./access";
import { ALL_PERMISSIONS, type PermissionKey } from "./permissions";
import { recordAudit } from "@/server/modules/audit/service";
import { badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import { roleInputSchema } from "@/lib/validation/member";
import { slugify } from "@/lib/utils";

export async function listRoles(ctx: AuthContext) {
  await authorize(ctx, "members.view");
  const db = await getDb();
  const [roleRows, perms, counts] = await Promise.all([
    db.select().from(roles).where(eq(roles.organizationId, ctx.organizationId)).orderBy(asc(roles.rank), asc(roles.name)),
    db
      .select({ roleId: rolePermissions.roleId, key: rolePermissions.permissionKey })
      .from(rolePermissions)
      .innerJoin(roles, eq(roles.id, rolePermissions.roleId))
      .where(eq(roles.organizationId, ctx.organizationId)),
    db
      .select({ roleId: userRoles.roleId, n: sql<number>`count(distinct ${userRoles.userId})::int` })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(roles.organizationId, ctx.organizationId))
      .groupBy(userRoles.roleId),
  ]);
  const byRole = new Map<string, PermissionKey[]>();
  for (const p of perms) (byRole.get(p.roleId) ?? byRole.set(p.roleId, []).get(p.roleId)!).push(p.key as PermissionKey);
  const countBy = new Map(counts.map((c) => [c.roleId, c.n]));
  return roleRows.map((r) => ({ ...r, permissions: byRole.get(r.id) ?? [], memberCount: countBy.get(r.id) ?? 0 }));
}

/** Verify role ids belong to the org and return their permission sets. */
export async function loadRoles(db: DbOrTx, organizationId: string, roleIds: string[]) {
  if (roleIds.length === 0) return [];
  const rows = await db
    .select({ id: roles.id, key: roles.key, name: roles.name })
    .from(roles)
    .where(and(eq(roles.organizationId, organizationId), inArray(roles.id, roleIds)));
  if (rows.length !== new Set(roleIds).size) throw badRequest("One or more roles are invalid");
  const perms = await db
    .select({ roleId: rolePermissions.roleId, key: rolePermissions.permissionKey })
    .from(rolePermissions)
    .where(inArray(rolePermissions.roleId, roleIds));
  return rows.map((r) => ({ ...r, permissions: perms.filter((p) => p.roleId === r.id).map((p) => p.key as PermissionKey) }));
}

/**
 * Privilege-escalation guard: an actor may only grant roles whose permissions they themselves hold
 * org-wide. (A Super Administrator holds every permission and can grant anything.)
 */
export function assertCanGrant(actor: AccessProfile, toGrant: { name: string; permissions: PermissionKey[] }[]) {
  for (const r of toGrant) {
    const missing = r.permissions.filter((p) => !actor.orgPermissions.has(p));
    if (missing.length) throw forbidden(`You cannot grant the role "${r.name}" because it includes permissions you do not hold`);
  }
}

function validatePermissionKeys(keys: string[]): PermissionKey[] {
  const valid = new Set<string>(ALL_PERMISSIONS);
  const bad = keys.filter((k) => !valid.has(k));
  if (bad.length) throw badRequest(`Unknown permissions: ${bad.join(", ")}`);
  return [...new Set(keys)] as PermissionKey[];
}

export async function createRole(ctx: AuthContext, input: unknown) {
  const actor = await authorize(ctx, "roles.manage");
  const data = roleInputSchema.parse(input);
  const permissions = validatePermissionKeys(data.permissions);
  assertCanGrant(actor, [{ name: data.name, permissions }]);
  const db = await getDb();
  const key = `custom_${slugify(data.name).replace(/-/g, "_") || "role"}`;
  return db.transaction(async (tx) => {
    const [exists] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.organizationId, ctx.organizationId), eq(roles.key, key)));
    if (exists) throw conflict("A role with this name already exists");
    const [role] = await tx
      .insert(roles)
      .values({ organizationId: ctx.organizationId, key, name: data.name, description: data.description ?? null, isSystem: false, rank: 100 })
      .returning();
    if (permissions.length) await tx.insert(rolePermissions).values(permissions.map((permissionKey) => ({ roleId: role!.id, permissionKey })));
    await recordAudit(ctx, { action: "role.create", entityType: "role", entityId: role!.id, newValue: { name: data.name, permissions } }, tx);
    return { ...role!, permissions };
  });
}

async function getEditableRole(ctx: AuthContext, id: string) {
  const db = await getDb();
  const [role] = await db.select().from(roles).where(and(eq(roles.id, id), eq(roles.organizationId, ctx.organizationId)));
  if (!role) throw notFound("Role");
  if (role.isSystem) throw forbidden("System roles are managed by the platform and cannot be modified. Create a custom role instead.");
  return role;
}

export async function updateRole(ctx: AuthContext, id: string, input: unknown) {
  const actor = await authorize(ctx, "roles.manage");
  const role = await getEditableRole(ctx, id);
  const data = roleInputSchema.parse(input);
  const permissions = validatePermissionKeys(data.permissions);
  assertCanGrant(actor, [{ name: data.name, permissions }]);
  const db = await getDb();
  const before = await db.select({ key: rolePermissions.permissionKey }).from(rolePermissions).where(eq(rolePermissions.roleId, id));
  return db.transaction(async (tx) => {
    const [updated] = await tx.update(roles).set({ name: data.name, description: data.description ?? null }).where(eq(roles.id, id)).returning();
    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
    if (permissions.length) await tx.insert(rolePermissions).values(permissions.map((permissionKey) => ({ roleId: id, permissionKey })));
    await recordAudit(
      ctx,
      {
        action: "role.update",
        entityType: "role",
        entityId: id,
        previousValue: { name: role.name, permissions: before.map((b) => b.key) },
        newValue: { name: data.name, permissions },
      },
      tx,
    );
    return { ...updated!, permissions };
  });
}

export async function deleteRole(ctx: AuthContext, id: string) {
  await authorize(ctx, "roles.manage");
  const role = await getEditableRole(ctx, id);
  const db = await getDb();
  const [inUse] = await db.select({ n: sql<number>`count(*)::int` }).from(userRoles).where(eq(userRoles.roleId, id));
  if ((inUse?.n ?? 0) > 0) throw conflict("This role is assigned to members. Reassign them before deleting it.");
  await db.delete(roles).where(eq(roles.id, id));
  await recordAudit(ctx, { action: "role.delete", entityType: "role", entityId: id, previousValue: { name: role.name } });
}

/** Number of active Super Administrators other than `exceptUserId`. */
export async function otherActiveSuperAdmins(db: DbOrTx, organizationId: string, exceptUserId: string) {
  const [r] = await db
    .select({ n: sql<number>`count(distinct ${users.id})::int` })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(
      and(
        eq(roles.organizationId, organizationId),
        eq(roles.key, "super_admin"),
        isNull(userRoles.companyId),
        eq(users.status, "active"),
        isNull(users.deletedAt),
        ne(users.id, exceptUserId),
      ),
    );
  return r?.n ?? 0;
}
