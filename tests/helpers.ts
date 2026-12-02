import { createTestDb, setDbOverride, type Db } from "@/server/db/client";
import { setupOrganization, createSession } from "@/server/modules/auth/service";
import { inviteMember } from "@/server/modules/members/service";
import { acceptInvitation } from "@/server/modules/auth/service";
import { getSystemRoleId } from "@/server/modules/rbac/sync";
import type { SystemRoleKey } from "@/server/modules/rbac/permissions";
import type { AuthContext } from "@/server/auth/context";
import { resetRateLimits } from "@/server/http/rate-limit";

export const PASSWORD = "CorrectHorse42battery";

export async function freshDb(): Promise<Db> {
  const db = await createTestDb();
  setDbOverride(db);
  resetRateLimits();
  return db;
}

export function ctxOf(user: { id: string; organizationId: string; email: string; name: string }): AuthContext {
  return { userId: user.id, organizationId: user.organizationId, email: user.email, name: user.name };
}

/** Creates an organization with a Super Administrator and returns its context. */
export async function bootstrapOrg(name = "Apex Agency", email = "owner@example.test") {
  const { org, user } = await setupOrganization(
    { organizationName: name, name: "Owner", email, password: PASSWORD },
    { ip: "127.0.0.1" },
  );
  return { org, owner: ctxOf(user) };
}

/** Invite + accept a member with the given org-wide system role. Returns a fresh context. */
export async function addMember(
  db: Db,
  admin: AuthContext,
  email: string,
  role: SystemRoleKey,
  companies: { companyId: string; isApprover?: boolean }[] = [],
) {
  const roleId = await getSystemRoleId(db, admin.organizationId, role);
  const { inviteUrl } = await inviteMember(admin, { email, name: email.split("@")[0], roleIds: [roleId], companies });
  const token = new URL(inviteUrl).searchParams.get("token")!;
  const { user } = await acceptInvitation({ token, name: email.split("@")[0]!, password: PASSWORD }, {});
  return ctxOf(user);
}

export { createSession };
