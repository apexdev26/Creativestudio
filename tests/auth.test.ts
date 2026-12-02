import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { PASSWORD, addMember, bootstrapOrg, freshDb } from "./helpers";
import {
  acceptInvitation,
  getInvitation,
  isSetupComplete,
  login,
  logout,
  setupOrganization,
  validateSessionToken,
} from "@/server/modules/auth/service";
import { inviteMember, updateMember } from "@/server/modules/members/service";
import { getSystemRoleId } from "@/server/modules/rbac/sync";
import { auditLogs, sessions, users } from "@/server/db/schema";
import type { Db } from "@/server/db/client";
import { hashToken } from "@/server/security/tokens";

let db: Db;
beforeEach(async () => {
  db = await freshDb();
});

describe("first-run setup", () => {
  it("creates org, system roles and super admin exactly once", async () => {
    expect(await isSetupComplete()).toBe(false);
    const { owner } = await bootstrapOrg();
    expect(await isSetupComplete()).toBe(true);
    await expect(
      setupOrganization({ organizationName: "Evil", name: "x", email: "x@example.test", password: PASSWORD }, {}),
    ).rejects.toMatchObject({ code: "conflict" });
    const audit = await db.select().from(auditLogs).where(eq(auditLogs.action, "organization.setup"));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.userId).toBe(owner.userId);
  });
  it("rejects weak passwords", async () => {
    await expect(
      setupOrganization({ organizationName: "Org", name: "x", email: "x@example.test", password: "weak" }, {}),
    ).rejects.toThrow();
  });
});

describe("login & sessions", () => {
  it("logs in with correct credentials (case-insensitive email) and validates the session", async () => {
    await bootstrapOrg();
    const { session } = await login({ email: "OWNER@example.test", password: PASSWORD }, { ip: "1.2.3.4" });
    const ctx = await validateSessionToken(session.token);
    expect(ctx?.email).toBe("owner@example.test");
    // Only a keyed hash of the token is stored.
    const rows = await db.select().from(sessions);
    expect(rows.some((r) => r.tokenHash === session.token)).toBe(false);
    expect(rows.some((r) => r.tokenHash === hashToken(session.token))).toBe(true);
  });

  it("returns the same generic error for unknown email and wrong password", async () => {
    await bootstrapOrg();
    const a = await login({ email: "nobody@example.test", password: PASSWORD }, {}).catch((e) => e);
    const b = await login({ email: "owner@example.test", password: "WrongPassword99" }, {}).catch((e) => e);
    expect(a.message).toBe("Invalid email or password");
    expect(b.message).toBe(a.message);
  });

  it("locks the account after repeated failures", async () => {
    await bootstrapOrg();
    for (let i = 0; i < 10; i++) await login({ email: "owner@example.test", password: "WrongPassword99" }, {}).catch(() => {});
    await expect(login({ email: "owner@example.test", password: PASSWORD }, {})).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("logout and expiry invalidate sessions", async () => {
    await bootstrapOrg();
    const { session } = await login({ email: "owner@example.test", password: PASSWORD }, {});
    await logout(session.token);
    expect(await validateSessionToken(session.token)).toBeNull();

    const s2 = (await login({ email: "owner@example.test", password: PASSWORD }, {})).session;
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(await validateSessionToken(s2.token)).toBeNull();
    expect(await validateSessionToken("not-a-real-token")).toBeNull();
    expect(await validateSessionToken(undefined)).toBeNull();
  });

  it("deactivating a member revokes their sessions and blocks login", async () => {
    const { owner } = await bootstrapOrg();
    const member = await addMember(db, owner, "m@example.test", "viewer");
    const { session } = await login({ email: "m@example.test", password: PASSWORD }, {});
    await updateMember(owner, member.userId, { status: "deactivated" });
    expect(await validateSessionToken(session.token)).toBeNull();
    await expect(login({ email: "m@example.test", password: PASSWORD }, {})).rejects.toMatchObject({ code: "unauthenticated" });
  });
});

describe("invitations", () => {
  it("are single-use and activate the invited user", async () => {
    const { owner } = await bootstrapOrg();
    const roleId = await getSystemRoleId(db, owner.organizationId, "viewer");
    const { inviteUrl } = await inviteMember(owner, { email: "new@example.test", name: "New", roleIds: [roleId] });
    const token = new URL(inviteUrl).searchParams.get("token")!;
    expect((await getInvitation(token))?.email).toBe("new@example.test");
    // Invited users cannot log in before accepting.
    await expect(login({ email: "new@example.test", password: PASSWORD }, {})).rejects.toBeTruthy();
    await acceptInvitation({ token, name: "New Person", password: PASSWORD }, {});
    const [u] = await db.select().from(users).where(eq(users.email, "new@example.test"));
    expect(u!.status).toBe("active");
    await expect(acceptInvitation({ token, name: "Again", password: PASSWORD }, {})).rejects.toMatchObject({ code: "bad_request" });
    expect(await getInvitation(token)).toBeNull();
  });

  it("rejects duplicate emails", async () => {
    const { owner } = await bootstrapOrg();
    const roleId = await getSystemRoleId(db, owner.organizationId, "viewer");
    await expect(inviteMember(owner, { email: "owner@example.test", name: "Dup", roleIds: [roleId] })).rejects.toMatchObject({
      code: "conflict",
    });
  });
});
