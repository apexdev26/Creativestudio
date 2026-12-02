import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { addMember, bootstrapOrg, freshDb, PASSWORD } from "./helpers";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { users } from "@/server/db/schema";
import { resetEnvCache } from "@/server/config/env";
import { login, requestSignup } from "@/server/modules/auth/service";
import { getMember, listAssignableMembers, listMembers, updateMember } from "@/server/modules/members/service";
import { listNotifications } from "@/server/modules/notifications/service";
import { getSystemRoleId } from "@/server/modules/rbac/sync";
import { getAccess } from "@/server/modules/rbac/access";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

let db: Db;
let owner: AuthContext;

beforeEach(async () => {
  db = await freshDb();
  delete process.env.SELF_SIGNUP;
  resetEnvCache();
  ({ owner } = await bootstrapOrg());
});

async function pendingUser(email = "new@example.test") {
  await requestSignup({ name: "New Person", email, password: PASSWORD }, { ip: "203.0.113.5" });
  const [u] = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
  return u!;
}

describe("self sign-up with admin approval", () => {
  it("creates a pending account with no roles that cannot sign in, and notifies admins", async () => {
    const u = await pendingUser("New@Example.test");
    expect(u.email).toBe("new@example.test");
    expect(u.status).toBe("pending");
    expect(u.organizationId).toBe(owner.organizationId);
    expect((await getMember(owner, u.id)).roles).toHaveLength(0);
    await expect(login({ email: u.email, password: PASSWORD }, {})).rejects.toMatchObject({ code: "forbidden" });
    await expect(login({ email: u.email, password: "wrong-password-1" }, {})).rejects.toMatchObject({ code: "unauthenticated" });
    const notes = await listNotifications(owner);
    expect(JSON.stringify(notes)).toContain("wants to join");
    expect((await listMembers(owner, { status: "pending" })).map((m) => m.id)).toEqual([u.id]);
    expect((await listAssignableMembers(owner)).some((m) => m.id === u.id)).toBe(false);
  });

  it("does not reveal existing accounts or overwrite them", async () => {
    const before = (await db.select().from(users).where(eq(users.email, owner.email)))[0]!;
    await expect(requestSignup({ name: "Hijack", email: owner.email, password: "SomethingElse123x" }, {})).resolves.toEqual({ ok: true });
    const after = (await db.select().from(users).where(eq(users.email, owner.email)))[0]!;
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.status).toBe("active");
    expect(after.name).toBe(before.name);
  });

  it("enforces the password policy", async () => {
    await expect(requestSignup({ name: "X", email: "weak@example.test", password: "short" }, {})).rejects.toMatchObject({ name: "ZodError" });
  });

  it("approval needs a role; approved members sign in with their roles", async () => {
    const u = await pendingUser();
    await expect(updateMember(owner, u.id, { status: "active" })).rejects.toMatchObject({ code: "bad_request" });
    const viewer = await getSystemRoleId(db, owner.organizationId, "viewer");
    const m = await updateMember(owner, u.id, { status: "active", roleIds: [viewer] });
    expect(m.status).toBe("active");
    const { session } = await login({ email: u.email, password: PASSWORD }, {});
    expect(session.mfaState).toBe("none");
    const access = await getAccess({ userId: u.id, organizationId: owner.organizationId, email: u.email, name: u.name });
    expect(access.orgPermissions.has("members.manage")).toBe(false);
  });

  it("only member managers can approve; rejection blocks sign-in", async () => {
    const u = await pendingUser();
    const viewerCtx = await addMember(db, owner, "viewer@example.test", "viewer");
    const viewer = await getSystemRoleId(db, owner.organizationId, "viewer");
    await expect(updateMember(viewerCtx, u.id, { status: "active", roleIds: [viewer] })).rejects.toMatchObject({ code: "forbidden" });
    await updateMember(owner, u.id, { status: "deactivated" });
    await expect(login({ email: u.email, password: PASSWORD }, {})).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("can be turned off", async () => {
    process.env.SELF_SIGNUP = "off";
    resetEnvCache();
    await expect(requestSignup({ name: "X", email: "off@example.test", password: PASSWORD }, {})).rejects.toMatchObject({ code: "forbidden" });
  });
});
