import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addMember, bootstrapOrg, freshDb, PASSWORD } from "./helpers";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { login } from "@/server/modules/auth/service";
import { cancelEmailChange, confirmEmailChange, getMyProfile, requestEmailChange, updateMyProfile } from "@/server/modules/auth/account";
import { confirmMfaEnrollment, currentStep, startMfaEnrollment, totpAt } from "@/server/modules/auth/mfa";
import { updateMember } from "@/server/modules/members/service";
import { setEmailSender } from "@/server/modules/email/service";
import { runWorkerOnce } from "@/server/modules/ai/jobs";
import { auditLogs, users } from "@/server/db/schema";

let db: Db;
let owner: AuthContext;
let sent: { to: string; subject: string; text: string }[];

async function deliver() {
  while (await runWorkerOnce("t", 10)) {
    /* drain queued emails */
  }
}

beforeEach(async () => {
  db = await freshDb();
  ({ owner } = await bootstrapOrg());
  sent = [];
});
afterEach(() => setEmailSender(undefined));

describe("own profile & sign-in email", () => {
  it("updates the display name", async () => {
    expect(await updateMyProfile(owner, { name: "  Deepa Owner " })).toEqual({ name: "Deepa Owner" });
    await expect(updateMyProfile(owner, { name: "" })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("without email delivery: re-authenticate, then the change applies immediately", async () => {
    await expect(requestEmailChange(owner, { newEmail: "new@example.test", currentPassword: "wrong-password-9" })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(requestEmailChange(owner, { newEmail: owner.email, currentPassword: PASSWORD })).rejects.toMatchObject({ code: "validation_failed" });
    const other = await addMember(db, owner, "taken@example.test", "viewer");
    await expect(requestEmailChange(owner, { newEmail: other.email.toUpperCase(), currentPassword: PASSWORD })).rejects.toMatchObject({ code: "conflict" });

    expect(await requestEmailChange(owner, { newEmail: " New.Owner@Example.test ", currentPassword: PASSWORD })).toEqual({ status: "changed", email: "new.owner@example.test" });
    await expect(login({ email: owner.email, password: PASSWORD }, {})).rejects.toMatchObject({ code: "unauthenticated" });
    expect((await login({ email: "new.owner@example.test", password: PASSWORD }, {})).user.id).toBe(owner.userId);
    const audits = await db.select().from(auditLogs).where(eq(auditLogs.action, "auth.email_change"));
    expect(audits.find((a) => a.status === "failure")!.newValue).toMatchObject({ reason: "wrong_password" });
    expect(audits.find((a) => a.status === "success")!.newValue).toMatchObject({ email: "new.owner@example.test", verified: false });
  });

  it("requires an authenticator code when two-step verification is on", async () => {
    const { secret } = await startMfaEnrollment(owner);
    await confirmMfaEnrollment(owner, { code: totpAt(secret, currentStep()) });
    await expect(requestEmailChange(owner, { newEmail: "x@example.test", currentPassword: PASSWORD })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(requestEmailChange(owner, { newEmail: "x@example.test", currentPassword: PASSWORD, code: "000000" })).rejects.toMatchObject({ code: "validation_failed" });
    expect((await requestEmailChange(owner, { newEmail: "x@example.test", currentPassword: PASSWORD, code: totpAt(secret, currentStep() + 1) })).status).toBe("changed");
  });

  it("with email delivery: waits for the link sent to the new address, and warns the old address", async () => {
    setEmailSender(async (m) => void sent.push({ to: m.to, subject: m.subject, text: m.text }));
    expect(await requestEmailChange(owner, { newEmail: "next@example.test", currentPassword: PASSWORD })).toEqual({ status: "verification_sent", pendingEmail: "next@example.test" });
    await deliver();
    expect(sent.map((s) => s.to).sort()).toEqual([owner.email, "next@example.test"].sort());
    expect(sent.find((s) => s.to === owner.email)!.text).toContain("next@example.test");
    expect((await getMyProfile(owner)).pendingEmail).toBe("next@example.test");
    // Nothing changes until confirmed.
    expect((await login({ email: owner.email, password: PASSWORD }, {})).user.id).toBe(owner.userId);

    const token = new URL(sent.find((s) => s.to === "next@example.test")!.text.match(/https?:\/\/\S+/)![0]).searchParams.get("token")!;
    expect(await confirmEmailChange({ token }, {})).toEqual({ email: "next@example.test" });
    await expect(confirmEmailChange({ token }, {})).rejects.toMatchObject({ code: "bad_request" }); // single use
    const [u] = await db.select().from(users).where(eq(users.id, owner.userId));
    expect(u!.email).toBe("next@example.test");
    expect((await getMyProfile({ ...owner, email: u!.email })).pendingEmail).toBeNull();
  });

  it("a pending change can be cancelled, and fails if the address was taken meanwhile", async () => {
    setEmailSender(async (m) => void sent.push({ to: m.to, subject: m.subject, text: m.text }));
    await requestEmailChange(owner, { newEmail: "later@example.test", currentPassword: PASSWORD });
    await deliver();
    const token = new URL(sent.find((s) => s.to === "later@example.test")!.text.match(/https?:\/\/\S+/)![0]).searchParams.get("token")!;
    await addMember(db, owner, "later@example.test", "viewer"); // someone else now uses it
    await expect(confirmEmailChange({ token }, {})).rejects.toMatchObject({ code: "conflict" });
    await cancelEmailChange(owner);
    expect((await getMyProfile(owner)).pendingEmail).toBeNull();
  });
});

describe("admin correcting a member's email", () => {
  it("members.manage can fix a member's email; not their own, not someone with more permissions; old address notified", async () => {
    const admin = await addMember(db, owner, "admin@example.test", "admin");
    const viewer = await addMember(db, owner, "viewr@example.test", "viewer");
    setEmailSender(async (m) => void sent.push({ to: m.to, subject: m.subject, text: m.text }));

    const updated = await updateMember(admin, viewer.userId, { email: "Viewer@Example.test" });
    expect(updated.email).toBe("viewer@example.test");
    await deliver();
    expect(sent.map((s) => s.to)).toEqual(["viewr@example.test"]);
    expect((await login({ email: "viewer@example.test", password: PASSWORD }, {})).user.id).toBe(viewer.userId);

    await expect(updateMember(admin, owner.userId, { email: "boss@example.test" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateMember(admin, admin.userId, { email: "me2@example.test" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(updateMember(admin, viewer.userId, { email: admin.email })).rejects.toMatchObject({ code: "conflict" });
    await expect(updateMember(viewer, admin.userId, { email: "z@example.test" })).rejects.toMatchObject({ code: "forbidden" });
  });
});
