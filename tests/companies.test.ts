import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { addMember, bootstrapOrg, freshDb } from "./helpers";
import type { Db } from "@/server/db/client";
import { auditLogs, companies, notifications } from "@/server/db/schema";
import {
  createCompany,
  deleteCompany,
  getCompany,
  getCompanyLogo,
  listCompanies,
  listCompanyMembers,
  setCompanyStatus,
  updateCompany,
  uploadCompanyLogo,
  upsertBrand,
} from "@/server/modules/companies/service";
import { assignCompany, unassignCompany } from "@/server/modules/members/service";
import { listNotifications, markRead, unreadCount } from "@/server/modules/notifications/service";

let db: Db;
beforeEach(async () => {
  db = await freshDb();
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe("company management", () => {
  it("creates, lists, searches and audits companies", async () => {
    const { owner } = await bootstrapOrg();
    const c = await createCompany(owner, {
      name: "Complete Homecare Ohio",
      website: "https://example.com",
      industry: "Home care",
      metaAdAccountId: "act_1234567890",
      advertisingObjectives: ["OUTCOME_LEADS"],
    });
    expect(c.slug).toBe("complete-homecare-ohio");
    const dup = await createCompany(owner, { name: "Complete Homecare Ohio" });
    expect(dup.slug).toBe("complete-homecare-ohio-2");
    expect((await listCompanies(owner, { q: "homecare" })).total).toBe(2);
    expect((await listCompanies(owner, { q: "nothing" })).total).toBe(0);
    const audit = await db.select().from(auditLogs).where(eq(auditLogs.action, "company.create"));
    expect(audit).toHaveLength(2);
  });

  it("validates input", async () => {
    const { owner } = await bootstrapOrg();
    await expect(createCompany(owner, { name: "x" })).rejects.toThrow();
    await expect(createCompany(owner, { name: "Valid Name", website: "javascript:alert(1)" })).rejects.toThrow();
    await expect(createCompany(owner, { name: "Valid Name", metaAdAccountId: "abc" })).rejects.toThrow();
    await expect(createCompany(owner, { name: "Valid Name", primaryContactEmail: "nope" })).rejects.toThrow();
  });

  it("PATCH only changes provided fields and records a diff", async () => {
    const { owner } = await bootstrapOrg();
    const c = await createCompany(owner, { name: "Acme Care", website: "https://acme.test", industry: "Care" });
    const u = await updateCompany(owner, c.id, { industry: "Healthcare" });
    expect(u.website).toBe("https://acme.test");
    expect(u.industry).toBe("Healthcare");
    const [log] = await db.select().from(auditLogs).where(eq(auditLogs.action, "company.update"));
    expect(log!.previousValue).toEqual({ industry: "Care" });
    expect(log!.newValue).toEqual({ industry: "Healthcare" });
  });

  it("deactivates and soft-deletes with name confirmation", async () => {
    const { owner } = await bootstrapOrg();
    const c = await createCompany(owner, { name: "Gone Co" });
    expect((await setCompanyStatus(owner, c.id, "inactive")).status).toBe("inactive");
    await expect(deleteCompany(owner, c.id, "wrong")).rejects.toMatchObject({ code: "conflict" });
    await deleteCompany(owner, c.id, "Gone Co");
    await expect(getCompany(owner, c.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await listCompanies(owner)).total).toBe(0);
    const [row] = await db.select().from(companies).where(eq(companies.id, c.id));
    expect(row!.deletedAt).not.toBeNull(); // retained for audit
    expect((await createCompany(owner, { name: "Gone Co" })).slug).toBe("gone-co");
  });

  it("stores brand guidelines with color validation", async () => {
    const { owner } = await bootstrapOrg();
    const c = await createCompany(owner, { name: "Brand Co" });
    const b = await upsertBrand(owner, c.id, { primaryColor: "#0A66C2", disclaimers: "Licensed in OH." });
    expect(b.primaryColor).toBe("#0A66C2");
    await expect(upsertBrand(owner, c.id, { primaryColor: "red" })).rejects.toThrow();
    expect((await getCompany(owner, c.id)).brand?.disclaimers).toBe("Licensed in OH.");
  });

  it("accepts real images as logos and rejects disguised files", async () => {
    const { owner } = await bootstrapOrg();
    const c = await createCompany(owner, { name: "Logo Co" });
    const good = new File([PNG], "logo.png", { type: "image/png" });
    const updated = await uploadCompanyLogo(owner, c.id, good);
    expect(updated.logoUrl).toContain(`/api/companies/${c.id}/logo`);
    expect((await getCompanyLogo(owner, c.id))?.data.equals(PNG)).toBe(true);
    const fake = new File([Buffer.from("<svg onload=alert(1)>")], "logo.png", { type: "image/png" });
    await expect(uploadCompanyLogo(owner, c.id, fake)).rejects.toMatchObject({ code: "bad_request" });
    const big = new File([Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)])], "big.png", { type: "image/png" });
    await expect(uploadCompanyLogo(owner, c.id, big)).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("company membership", () => {
  it("assigns and unassigns members, notifying the assignee", async () => {
    const { owner } = await bootstrapOrg();
    const c = await createCompany(owner, { name: "Team Co" });
    const m = await addMember(db, owner, "m@example.test", "approver");
    await assignCompany(owner, { userId: m.userId, companyId: c.id, isApprover: true });
    const members = await listCompanyMembers(owner, c.id);
    expect(members.map((x) => [x.email, x.isApprover])).toEqual([["m@example.test", true]]);
    expect(await unreadCount(m)).toBe(1);
    const [n] = await listNotifications(m);
    expect(n!.link).toBe(`/companies/${c.id}`);
    await markRead(m);
    expect(await unreadCount(m)).toBe(0);
    // Users cannot mark other users' notifications.
    const other = await db.select().from(notifications).where(and(eq(notifications.userId, m.userId)));
    expect((await markRead(owner, other.map((o) => o.id))).updated).toBe(0);

    await unassignCompany(owner, { userId: m.userId, companyId: c.id });
    expect(await listCompanyMembers(owner, c.id)).toHaveLength(0);
    await expect(getCompany({ ...m, access: undefined }, c.id)).rejects.toMatchObject({ code: "not_found" });
  });
});
