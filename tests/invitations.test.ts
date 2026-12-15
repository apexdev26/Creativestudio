import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addMember, bootstrapOrg, freshDb, PASSWORD } from "./helpers";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { acceptInvitation, login } from "@/server/modules/auth/service";
import { assignCompany, inviteMember, resendInvitation } from "@/server/modules/members/service";
import { createCompany } from "@/server/modules/companies/service";
import { getSystemRoleId } from "@/server/modules/rbac/sync";
import { setEmailSender } from "@/server/modules/email/service";
import { runWorkerOnce } from "@/server/modules/ai/jobs";

let db: Db;
let owner: AuthContext;
let sent: { to: string; subject: string; text: string; html: string }[];

async function deliver() {
  while (await runWorkerOnce("t", 10)) {
    /* drain queued emails */
  }
}
const tokenIn = (text: string) => new URL(text.match(/https?:\/\/\S+accept-invite\S+/)![0]).searchParams.get("token")!;

beforeEach(async () => {
  db = await freshDb();
  ({ owner } = await bootstrapOrg());
  sent = [];
});
afterEach(() => setEmailSender(undefined));

describe("member invitations by email", () => {
  it("emails the invitation with inviter, role, companies and a working one-time link", async () => {
    setEmailSender(async (m) => void sent.push({ to: m.to, subject: m.subject, text: m.text, html: m.html }));
    const company = await createCompany(owner, { name: "Homecare Texas" });
    const roleId = await getSystemRoleId(db, owner.organizationId, "viewer");
    const res = await inviteMember(owner, { email: "new.person@example.test", name: "New Person", roleIds: [roleId], companies: [{ companyId: company.id }] });
    expect(res).toMatchObject({ emailQueued: true, emailEnabled: true, emailTo: "new.person@example.test" });

    await deliver();
    expect(sent).toHaveLength(1);
    const mail = sent[0]!;
    expect(mail.to).toBe("new.person@example.test");
    expect(mail.subject).toBe("Owner invited you to Koda Creative Studio");
    expect(mail.text).toContain("Hi New Person,");
    expect(mail.text).toContain("Your role: Viewer");
    expect(mail.text).toContain("Companies: Homecare Texas");
    expect(mail.text).toContain("Sign-in email: new.person@example.test");
    expect(mail.html).toContain("Accept invitation");
    expect(mail.html).toContain("If the button doesn't work");
    expect(mail.text).not.toContain("{{");

    // The emailed link activates the account.
    const { user } = await acceptInvitation({ token: tokenIn(mail.text), name: "New Person", password: PASSWORD }, {});
    expect(user.status).toBe("active");
    expect((await login({ email: "new.person@example.test", password: PASSWORD }, {})).user.id).toBe(user.id);
  });

  it("resending emails a fresh link and invalidates the old one", async () => {
    setEmailSender(async (m) => void sent.push({ to: m.to, subject: m.subject, text: m.text, html: m.html }));
    const roleId = await getSystemRoleId(db, owner.organizationId, "viewer");
    const first = await inviteMember(owner, { email: "again@example.test", name: "Again", roleIds: [roleId], companies: [] });
    const second = await resendInvitation(owner, first.member.id);
    expect(second).toMatchObject({ emailQueued: true, emailTo: "again@example.test" });
    await deliver();
    expect(sent.map((s) => s.to)).toEqual(["again@example.test", "again@example.test"]);
    await expect(acceptInvitation({ token: tokenIn(sent[0]!.text), name: "Again", password: PASSWORD }, {})).rejects.toBeTruthy();
    expect((await acceptInvitation({ token: tokenIn(sent[1]!.text), name: "Again", password: PASSWORD }, {})).user.status).toBe("active");
  });

  it("without email delivery the invitation is still created and the admin is told no email was sent", async () => {
    const roleId = await getSystemRoleId(db, owner.organizationId, "viewer");
    const res = await inviteMember(owner, { email: "manual@example.test", name: "Manual", roleIds: [roleId], companies: [] });
    expect(res).toMatchObject({ emailQueued: false, emailEnabled: false, emailTo: "manual@example.test" });
    expect(res.inviteUrl).toContain("/accept-invite?token=");
  });

  it("emails an existing member when they are added to a company", async () => {
    const member = await addMember(db, owner, "existing@example.test", "viewer");
    setEmailSender(async (m) => void sent.push({ to: m.to, subject: m.subject, text: m.text, html: m.html }));
    const company = await createCompany(owner, { name: "Homecare Ohio" });
    await assignCompany(owner, { userId: member.userId, companyId: company.id, isApprover: true, roleIds: [] });
    await deliver();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("existing@example.test");
    expect(sent[0]!.subject).toBe("You were assigned to Homecare Ohio");
    expect(sent[0]!.text).toContain("You are an approver for this company.");
  });
});
