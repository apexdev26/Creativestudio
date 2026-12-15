import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addMember, bootstrapOrg, freshDb } from "./helpers";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { inviteMember } from "@/server/modules/members/service";
import { getSystemRoleId } from "@/server/modules/rbac/sync";
import { emailAvailable } from "@/server/modules/email/service";
import {
  getEmailSettings,
  removeEmailSettings,
  saveEmailSettings,
  sendTestEmail,
  setSmtpTransportFactory,
  type SmtpTransportOptions,
} from "@/server/modules/email/settings";
import { runWorkerOnce } from "@/server/modules/ai/jobs";
import { aiGenerationJobs, organizations, secretVault } from "@/server/db/schema";
import { withOrgScope } from "@/server/security/vault";

let db: Db;
let owner: AuthContext;
let conns: SmtpTransportOptions[];
let mails: Record<string, unknown>[];
let failWith: Error | null;

const SETTINGS = {
  enabled: true,
  host: "smtp.example.com",
  port: 587,
  security: "starttls",
  username: "mailer@example.com",
  password: "app-password-123",
  fromEmail: "No-Reply@Example.com",
  fromName: "Koda Creative Studio",
  replyTo: "support@example.com",
};

async function deliver() {
  while (await runWorkerOnce("t", 10)) {
    /* drain */
  }
}

beforeEach(async () => {
  db = await freshDb();
  ({ owner } = await bootstrapOrg());
  conns = [];
  mails = [];
  failWith = null;
  setSmtpTransportFactory((opts) => {
    conns.push(opts);
    return {
      sendMail: (async (m: Record<string, unknown>) => {
        if (failWith) throw failWith;
        mails.push(m);
        return {};
      }) as never,
      close: () => undefined,
    };
  });
});
afterEach(() => setSmtpTransportFactory(undefined));

describe("SMTP settings (Settings → Email delivery)", () => {
  it("saves settings with the password encrypted in the vault, never returned", async () => {
    expect((await getEmailSettings(owner)).active.source).toBe("none");
    const view = await saveEmailSettings(owner, SETTINGS);
    expect(view.settings).toMatchObject({ enabled: true, host: "smtp.example.com", port: 587, fromEmail: "no-reply@example.com" });
    expect(view.hasPassword).toBe(true);
    expect(view.active.source).toBe("settings");
    expect(JSON.stringify(view)).not.toContain("app-password-123");

    const [org] = await db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, owner.organizationId));
    expect(JSON.stringify(org!.settings)).not.toContain("app-password-123");
    const vault = await withOrgScope(owner.organizationId, (tx) => tx.select().from(secretVault).where(eq(secretVault.ownerType, "email_smtp")));
    expect(vault).toHaveLength(1);
    expect(vault[0]!.ciphertext).not.toContain("app-password-123");

    // Blank password keeps the saved one.
    await saveEmailSettings(owner, { ...SETTINGS, password: "", fromName: "Bright Koda" });
    expect((await getEmailSettings(owner)).hasPassword).toBe(true);
  });

  it("sends invitation emails through the saved SMTP server", async () => {
    expect(await emailAvailable(owner.organizationId)).toBe(false);
    await saveEmailSettings(owner, SETTINGS);
    expect(await emailAvailable(owner.organizationId)).toBe(true);

    const roleId = await getSystemRoleId(db, owner.organizationId, "viewer");
    const res = await inviteMember(owner, { email: "invitee@example.test", name: "Invitee", roleIds: [roleId], companies: [] });
    expect(res).toMatchObject({ emailQueued: true, emailEnabled: true });
    await deliver();

    expect(conns[0]).toMatchObject({
      host: "smtp.example.com",
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: "mailer@example.com", pass: "app-password-123" },
      tls: { minVersion: "TLSv1.2", servername: "smtp.example.com" },
    });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "invitee@example.test", from: { name: "Koda Creative Studio", address: "no-reply@example.com" }, replyTo: "support@example.com" });
    expect(String(mails[0]!.subject)).toContain("invited you to");
  });

  it("switched off: nothing goes through SMTP and the app falls back to the environment (none here)", async () => {
    await saveEmailSettings(owner, { ...SETTINGS, enabled: false });
    expect((await getEmailSettings(owner)).active.source).toBe("none");
    expect(await emailAvailable(owner.organizationId)).toBe(false);
  });

  it("test email: success and a readable failure, without leaking the password", async () => {
    await saveEmailSettings(owner, SETTINGS);
    expect(await sendTestEmail(owner, { ...SETTINGS, password: "" })).toMatchObject({ ok: true });
    expect(mails[0]).toMatchObject({ to: owner.email });
    expect(conns[0]!.auth!.pass).toBe("app-password-123"); // blank = saved password
    expect((await getEmailSettings(owner)).settings!.lastTest).toMatchObject({ ok: true });

    failWith = Object.assign(new Error("Invalid login: 535 5.7.8 app-password-123 rejected"), { code: "EAUTH", responseCode: 535 });
    const err = await sendTestEmail(owner, { ...SETTINGS, password: "" }).catch((e) => e);
    expect(err.message).toContain("rejected the username or password");
    expect(err.message).not.toContain("app-password-123");
    expect((await getEmailSettings(owner)).settings!.lastTest).toMatchObject({ ok: false });
  });

  it("a failing SMTP server makes the email job fail with a clear reason", async () => {
    await saveEmailSettings(owner, SETTINGS);
    failWith = Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });
    const roleId = await getSystemRoleId(db, owner.organizationId, "viewer");
    await inviteMember(owner, { email: "later@example.test", name: "Later", roleIds: [roleId], companies: [] });
    await runWorkerOnce("t", 10);
    const [job] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.jobType, "email.send"));
    expect(job!.error ?? "").toContain("Couldn't connect to the SMTP server");
    expect(job!.status).not.toBe("succeeded");
  });

  it("validates input and requires settings.manage", async () => {
    await expect(saveEmailSettings(owner, { ...SETTINGS, host: "not a host" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(saveEmailSettings(owner, { ...SETTINGS, fromName: "Evil\r\nBcc: x@y.z" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(saveEmailSettings(owner, { ...SETTINGS, password: "", username: "someone@example.com" })).rejects.toMatchObject({ code: "validation_failed" });
    const viewer = await addMember(db, owner, "viewer@example.test", "viewer");
    await expect(getEmailSettings(viewer)).rejects.toMatchObject({ code: "forbidden" });
    await expect(saveEmailSettings(viewer, SETTINGS)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("never reuses the saved password for a different server or username", async () => {
    await saveEmailSettings(owner, SETTINGS);
    const keep = { ...SETTINGS, password: "" };
    // Same server and account: the saved password may be reused.
    await expect(saveEmailSettings(owner, { ...keep, fromName: "Renamed" })).resolves.toBeTruthy();
    // Another host, port or username without retyping the password is refused (save and test email).
    await expect(saveEmailSettings(owner, { ...keep, host: "smtp.attacker.example" })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(saveEmailSettings(owner, { ...keep, port: 2525 })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(saveEmailSettings(owner, { ...keep, username: "other@example.com" })).rejects.toMatchObject({ code: "validation_failed" });
    const before = conns.length;
    await expect(sendTestEmail(owner, { ...keep, host: "smtp.attacker.example" })).rejects.toMatchObject({ code: "validation_failed" });
    expect(conns.length).toBe(before); // no connection was opened with the saved password
    // Typing the password again is accepted.
    await expect(saveEmailSettings(owner, { ...SETTINGS, host: "smtp.other.example", password: "new-pass-456" })).resolves.toBeTruthy();
  });

  it("remove deletes the settings and the stored password", async () => {
    await saveEmailSettings(owner, SETTINGS);
    const view = await removeEmailSettings(owner);
    expect(view.settings).toBeNull();
    expect(view.hasPassword).toBe(false);
    const vault = await withOrgScope(owner.organizationId, (tx) => tx.select().from(secretVault).where(eq(secretVault.ownerType, "email_smtp")));
    expect(vault).toHaveLength(0);
  });
});
