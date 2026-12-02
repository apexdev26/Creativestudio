import "server-only";
import { and, eq, notInArray, sql } from "drizzle-orm";
import type { DbOrTx } from "@/server/db/client";
import { organizations, permissions, rolePermissions, roles } from "@/server/db/schema";
import { ALL_PERMISSIONS, PERMISSIONS, SYSTEM_ROLES, type SystemRoleKey } from "./permissions";

/** Upsert the permission catalogue from code and remove permissions that no longer exist. Idempotent. */
export async function syncPermissionCatalogue(db: DbOrTx) {
  const rows = ALL_PERMISSIONS.map((key) => ({ key, ...PERMISSIONS[key] }));
  await db
    .insert(permissions)
    .values(rows)
    .onConflictDoUpdate({
      target: permissions.key,
      set: { category: sql`excluded.category`, description: sql`excluded.description` },
    });
  await db.delete(permissions).where(notInArray(permissions.key, ALL_PERMISSIONS));
}

/** Ensure the 8 system roles exist for an organization with exactly their code-defined permissions. */
export async function ensureSystemRoles(db: DbOrTx, organizationId: string) {
  for (const [key, def] of Object.entries(SYSTEM_ROLES) as [SystemRoleKey, (typeof SYSTEM_ROLES)[SystemRoleKey]][]) {
    const [role] = await db
      .insert(roles)
      .values({ organizationId, key, name: def.name, description: def.description, isSystem: true, rank: def.rank })
      .onConflictDoUpdate({
        target: [roles.organizationId, roles.key],
        set: { name: def.name, description: def.description, isSystem: true, rank: def.rank },
      })
      .returning({ id: roles.id });
    if (!role) continue;
    await db
      .delete(rolePermissions)
      .where(and(eq(rolePermissions.roleId, role.id), notInArray(rolePermissions.permissionKey, def.permissions)));
    await db
      .insert(rolePermissions)
      .values(def.permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })))
      .onConflictDoNothing();
  }
}

export async function syncPermissionsAndSystemRoles(db: DbOrTx) {
  await syncPermissionCatalogue(db);
  const orgs = await db.select({ id: organizations.id }).from(organizations);
  for (const o of orgs) await ensureSystemRoles(db, o.id);
}

export async function getSystemRoleId(db: DbOrTx, organizationId: string, key: SystemRoleKey) {
  const [r] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(eq(roles.organizationId, organizationId), eq(roles.key, key)));
  if (!r) throw new Error(`System role ${key} missing for organization`);
  return r.id;
}
