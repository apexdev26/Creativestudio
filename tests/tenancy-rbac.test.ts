import { beforeEach, describe, expect, it } from "vitest";
import { addMember, bootstrapOrg, ctxOf, freshDb, PASSWORD } from "./helpers";
import type { Db } from "@/server/db/client";
import { organizations, userRoles, users } from "@/server/db/schema";
import { ensureSystemRoles, getSystemRoleId } from "@/server/modules/rbac/sync";
import { hashPassword } from "@/server/security/password";
import { createCompany, getCompany, listCompanies, updateCompany } from "@/server/modules/companies/service";
import { assignCompany, inviteMember, listMembers, updateMember } from "@/server/modules/members/service";
import { createRole, deleteRole, listRoles, updateRole } from "@/server/modules/rbac/roles";
import { getAccess, can } from "@/server/modules/rbac/access";
import { listAuditLogs } from "@/server/modules/audit/service";
import { getOverview } from "@/server/modules/dashboard/service";

let db: Db;
beforeEach(async () => {
  db = await freshDb();
});

/** A second, unrelated organization inserted directly (setup only allows one bootstrap). */
async function otherOrg() {
  const [org] = await db.insert(organizations).values({ name: "Rival", slug: "rival" }).returning();
  await ensureSystemRoles(db, org!.id);
  const [u] = await db
    .insert(users)
    .values({ organizationId: org!.id, email: "rival@example.test", name: "Rival", status: "active", passwordHash: await hashPassword(PASSWORD) })
    .returning();
  await db.insert(userRoles).values({ userId: u!.id, roleId: await getSystemRoleId(db, org!.id, "super_admin") });
  return ctxOf(u!);
}

describe("tenant isolation", () => {
  it("users in another organization can never see or modify a company (404, not 403)", async () => {
    const { owner } = await bootstrapOrg();
    const company = await createCompany(owner, { name: "Complete Homecare Ohio" });
    const rival = await otherOrg();
    expect((await listCompanies(rival)).items).toHaveLength(0);
    await expect(getCompany(rival, company.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(updateCompany(rival, company.id, { name: "Hacked" })).rejects.toMatchObject({ code: "not_found" });
    expect((await listMembers(rival)).map((m) => m.email)).toEqual(["rival@example.test"]);
    expect((await listAuditLogs(rival, {})).items.every((a) => a.organizationId === rival.organizationId)).toBe(true);
  });

  it("members only see companies they are assigned to", async () => {
    const { owner } = await bootstrapOrg();
    const a = await createCompany(owner, { name: "Company A" });
    const b = await createCompany(owner, { name: "Company B" });
    const viewer = await addMember(db, owner, "viewer@example.test", "viewer", [{ companyId: a.id }]);
    const list = await listCompanies(viewer);
    expect(list.items.map((c) => c.name)).toEqual(["Company A"]);
    await expect(getCompany(viewer, b.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await getCompany(viewer, a.id)).name).toBe("Company A");
    const overview = await getOverview(viewer);
    expect(overview.metrics.totalCompanies).toEqual({ value: 1, available: true });
    await expect(getOverview(viewer, { companyId: b.id })).rejects.toMatchObject({ code: "not_found" });
  });

  it("admins (companies.access_all) see every company in their org", async () => {
    const { owner } = await bootstrapOrg();
    await createCompany(owner, { name: "Alpha Co" });
    await createCompany(owner, { name: "Beta Co" });
    const admin = await addMember(db, owner, "admin@example.test", "admin");
    expect((await listCompanies(admin)).total).toBe(2);
  });
});

describe("role-based permissions", () => {
  it("viewers cannot edit, create or manage members", async () => {
    const { owner } = await bootstrapOrg();
    const a = await createCompany(owner, { name: "Alpha Co" });
    const viewer = await addMember(db, owner, "v@example.test", "viewer", [{ companyId: a.id }]);
    await expect(updateCompany(viewer, a.id, { name: "X" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(createCompany(viewer, { name: "New" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(listAuditLogs(viewer, {})).rejects.toMatchObject({ code: "forbidden" });
    const roleId = await getSystemRoleId(db, owner.organizationId, "viewer");
    await expect(inviteMember(viewer, { email: "z@example.test", name: "Z", roleIds: [roleId] })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("company-scoped roles apply only in that company", async () => {
    const { owner } = await bootstrapOrg();
    const a = await createCompany(owner, { name: "Alpha Co" });
    const b = await createCompany(owner, { name: "Beta Co" });
    const member = await addMember(db, owner, "m@example.test", "viewer", [{ companyId: a.id }, { companyId: b.id }]);
    const approver = await getSystemRoleId(db, owner.organizationId, "approver");
    await assignCompany(owner, { userId: member.userId, companyId: a.id, isApprover: true, roleIds: [approver] });
    const access = await getAccess({ ...member, access: undefined });
    expect(can(access, "creatives.approve", a.id)).toBe(true);
    expect(can(access, "creatives.approve", b.id)).toBe(false);
    expect(can(access, "creatives.approve")).toBe(false);
  });

  it("org-level permissions are ignored when granted through a company-scoped role", async () => {
    const { owner } = await bootstrapOrg();
    const a = await createCompany(owner, { name: "Alpha Co" });
    const member = await addMember(db, owner, "m2@example.test", "viewer", [{ companyId: a.id }]);
    const adminRole = await getSystemRoleId(db, owner.organizationId, "admin");
    await assignCompany(owner, { userId: member.userId, companyId: a.id, roleIds: [adminRole] });
    const access = await getAccess({ ...member, access: undefined });
    expect(access.accessAll).toBe(false);
    expect(can(access, "companies.manage", a.id)).toBe(true);
    expect(can(access, "members.manage")).toBe(false);
  });

  it("prevents privilege escalation: an Administrator cannot grant Super Administrator", async () => {
    const { owner } = await bootstrapOrg();
    const admin = await addMember(db, owner, "admin@example.test", "admin");
    const superRole = await getSystemRoleId(db, owner.organizationId, "super_admin");
    await expect(inviteMember(admin, { email: "x@example.test", name: "X", roleIds: [superRole] })).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateMember(admin, admin.userId, { roleIds: [superRole] })).rejects.toMatchObject({ code: "forbidden" });
    // â€¦and cannot modify the Super Administrator.
    await expect(updateMember(admin, owner.userId, { status: "deactivated" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("keeps at least one active Super Administrator", async () => {
    const { owner } = await bootstrapOrg();
    const viewerRole = await getSystemRoleId(db, owner.organizationId, "viewer");
    await expect(updateMember(owner, owner.userId, { roleIds: [viewerRole] })).rejects.toMatchObject({ code: "conflict" });
    await expect(updateMember(owner, owner.userId, { status: "deactivated" })).rejects.toBeTruthy();
  });

  it("supports custom roles; system roles are immutable", async () => {
    const { owner } = await bootstrapOrg();
    const role = await createRole(owner, { name: "Regional Reviewer", permissions: ["companies.view", "creatives.view", "creatives.approve"] });
    expect(role.permissions).toContain("creatives.approve");
    await expect(createRole(owner, { name: "Bad", permissions: ["not.a.permission"] })).rejects.toMatchObject({ code: "bad_request" });
    const updated = await updateRole(owner, role.id, { name: "Regional Reviewer", permissions: ["companies.view"] });
    expect(updated.permissions).toEqual(["companies.view"]);
    const all = await listRoles(owner);
    expect(all.filter((r) => r.isSystem)).toHaveLength(8);
    const sys = all.find((r) => r.key === "viewer")!;
    await expect(updateRole(owner, sys.id, { name: "Viewer", permissions: [] })).rejects.toMatchObject({ code: "forbidden" });
    await deleteRole(owner, role.id);
    expect((await listRoles(owner)).some((r) => r.id === role.id)).toBe(false);
  });

  it("refuses to delete a role that is in use", async () => {
    const { owner } = await bootstrapOrg();
    const role = await createRole(owner, { name: "Temp", permissions: ["companies.view"] });
    await addMember(db, owner, "t@example.test", "viewer");
    const [m] = await db.select().from(users).where((await import("drizzle-orm")).eq(users.email, "t@example.test"));
    await updateMember(owner, m!.id, { roleIds: [role.id] });
    await expect(deleteRole(owner, role.id)).rejects.toMatchObject({ code: "conflict" });
  });
});
