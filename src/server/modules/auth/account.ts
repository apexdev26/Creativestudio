import "server-only";
import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type DbOrTx } from "@/server/db/client";
import { emailChangeTokens, passwordResetTokens, sessions, users } from "@/server/db/schema";
import { notify } from "@/server/modules/notifications/service";
import type { AuthContext } from "@/server/auth/context";
import { AppError, badRequest, notFound } from "@/server/http/errors";
import { hashPassword, passwordPolicyError, verifyPassword } from "@/server/security/password";
import { generateToken, hashToken } from "@/server/security/tokens";
import { recordAudit } from "@/server/modules/audit/service";
import { absoluteLink, emailEnabled, queueEmail, renderEmail } from "@/server/modules/email/service";
import type { RequestMeta } from "./service";
import { APP_NAME_TOKEN } from "@/lib/branding";

const RESET_TTL_MINUTES = 60;

const newPassword = z.string().superRefine((v, c) => {
  const err = passwordPolicyError(v);
  if (err) c.addIssue({ code: "custom", message: err });
});

export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(256), newPassword });
export const resetRequestSchema = z.object({ email: z.email().max(254).transform((e) => e.toLowerCase()) });
export const resetConfirmSchema = z.object({ token: z.string().min(20).max(200), password: newPassword });

/** Change password (current password required). Signs out every other session. */
export async function changePassword(ctx: AuthContext, raw: unknown) {
  const data = changePasswordSchema.parse(raw);
  const db = await getDb();
  const [u] = await db.select().from(users).where(and(eq(users.id, ctx.userId), isNull(users.deletedAt)));
  if (!u?.passwordHash) throw notFound("User");
  if (!(await verifyPassword(data.currentPassword, u.passwordHash))) {
    await recordAudit(ctx, { action: "auth.password_change", entityType: "user", entityId: u.id, status: "failure" });
    throw new AppError("validation_failed", "Current password is incorrect.", { fieldErrors: { currentPassword: ["Incorrect password"] } });
  }
  if (await verifyPassword(data.newPassword, u.passwordHash)) throw new AppError("validation_failed", "Choose a password you haven't used for this account.", { fieldErrors: { newPassword: ["Same as current password"] } });
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash: await hashPassword(data.newPassword), passwordChangedAt: new Date() }).where(eq(users.id, u.id));
    await tx.delete(sessions).where(ctx.sessionId ? and(eq(sessions.userId, u.id), ne(sessions.id, ctx.sessionId)) : eq(sessions.userId, u.id));
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, u.id));
    await recordAudit(ctx, { action: "auth.password_change", entityType: "user", entityId: u.id }, tx);
  });
}

/**
 * Request a reset link. Always resolves the same way (no account enumeration). A link is only created
 * for active accounts and only sent when an email driver is configured; earlier unused links are revoked.
 */
export async function requestPasswordReset(raw: unknown, meta: RequestMeta) {
  const { email } = resetRequestSchema.parse(raw);
  const db = await getDb();
  const [u] = await db.select().from(users).where(and(eq(users.email, email), isNull(users.deletedAt)));
  if (!u || u.status !== "active" || !u.passwordHash || !emailEnabled()) return { emailEnabled: emailEnabled() };
  const token = generateToken();
  await db.transaction(async (tx) => {
    await tx.delete(passwordResetTokens).where(and(eq(passwordResetTokens.userId, u.id), isNull(passwordResetTokens.usedAt)));
    await tx.insert(passwordResetTokens).values({
      organizationId: u.organizationId,
      userId: u.id,
      tokenHash: hashToken(`pwreset:${token}`),
      expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
      requestedIp: meta.ip ?? null,
    });
    const link = absoluteLink(`/reset-password?token=${encodeURIComponent(token)}`);
    await queueEmail(
      u.organizationId,
      {
        to: u.email,
        ...renderEmail({
          title: `Reset your ${APP_NAME_TOKEN} password`,
          body: `Someone (hopefully you) asked to reset the password for ${u.email}. The link works once and expires in ${RESET_TTL_MINUTES} minutes. If you didn't ask for this, ignore this email — your password stays the same.`,
          link,
          linkLabel: "Choose a new password",
          footer: `Sent because a password reset was requested for your ${APP_NAME_TOKEN} account.`,
        }),
      },
      tx,
    );
    // Anonymous requester: no actor, but keep IP/user agent.
    const anonymous = { organizationId: u.organizationId, userId: null, email: null, ...meta } as unknown as AuthContext;
    await recordAudit(anonymous, { action: "auth.password_reset_request", entityType: "user", entityId: u.id }, tx);
  });
  return { emailEnabled: true };
}

/** Set a new password from a reset link. Signs out every session; MFA (if enrolled) is still required at sign-in. */
export async function resetPassword(raw: unknown, meta: RequestMeta) {
  const data = resetConfirmSchema.parse(raw);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [t] = await tx
      .select()
      .from(passwordResetTokens)
      .where(and(eq(passwordResetTokens.tokenHash, hashToken(`pwreset:${data.token}`)), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, new Date())))
      .for("update");
    if (!t) throw badRequest("This reset link is invalid or has expired. Request a new one.");
    const [u] = await tx
      .update(users)
      .set({ passwordHash: await hashPassword(data.password), passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null })
      .where(and(eq(users.id, t.userId), eq(users.status, "active"), isNull(users.deletedAt)))
      .returning();
    if (!u) throw badRequest("This reset link is no longer valid.");
    await tx.update(passwordResetTokens).set({ usedAt: new Date() }).where(eq(passwordResetTokens.id, t.id));
    await tx.delete(sessions).where(eq(sessions.userId, u.id));
    await recordAudit({ organizationId: u.organizationId, userId: u.id, email: u.email, ...meta }, { action: "auth.password_reset", entityType: "user", entityId: u.id }, tx);
  });
}

// ── Profile & sign-in email ─────────────────────────────────────────────────────

const EMAIL_CHANGE_TTL_HOURS = 24;
// Trim before validating, so an address pasted with surrounding spaces is accepted.
const emailField = z.string().trim().pipe(z.email().max(254)).transform((e) => e.toLowerCase());

export const profileSchema = z.object({ name: z.string().trim().min(1).max(120) });
export const emailChangeSchema = z.object({
  newEmail: emailField,
  currentPassword: z.string().min(1).max(256),
  /** Required when two-step verification is on. */
  code: z.string().trim().min(6).max(32).optional(),
});
export const emailConfirmSchema = z.object({ token: z.string().min(20).max(200) });

export async function getMyProfile(ctx: AuthContext) {
  const db = await getDb();
  const [u] = await db.select({ name: users.name, email: users.email, mfaEnabledAt: users.mfaEnabledAt }).from(users).where(eq(users.id, ctx.userId));
  if (!u) throw notFound("User");
  const [pending] = await db
    .select({ newEmail: emailChangeTokens.newEmail, expiresAt: emailChangeTokens.expiresAt })
    .from(emailChangeTokens)
    .where(and(eq(emailChangeTokens.userId, ctx.userId), isNull(emailChangeTokens.usedAt), gt(emailChangeTokens.expiresAt, new Date())))
    .orderBy(desc(emailChangeTokens.createdAt))
    .limit(1);
  return { name: u.name, email: u.email, mfaEnabled: !!u.mfaEnabledAt, pendingEmail: pending?.newEmail ?? null, pendingExpiresAt: pending?.expiresAt ?? null, emailDelivery: emailEnabled() };
}

export async function updateMyProfile(ctx: AuthContext, raw: unknown) {
  const { name } = profileSchema.parse(raw);
  const db = await getDb();
  const [u] = await db.update(users).set({ name }).where(eq(users.id, ctx.userId)).returning({ name: users.name });
  if (!u) throw notFound("User");
  if (name !== ctx.name) await recordAudit(ctx, { action: "auth.profile_update", entityType: "user", entityId: ctx.userId, previousValue: { name: ctx.name }, newValue: { name } });
  return { name: u.name };
}

async function assertEmailFree(email: string, exceptUserId: string, db: DbOrTx) {
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (taken && taken.id !== exceptUserId) throw new AppError("conflict", "That email address is already used by another account.", { fieldErrors: { newEmail: ["Already in use"] } });
}

/**
 * Change your own sign-in email. Requires the current password (and an authenticator code when two-step
 * verification is on). With an email driver configured, the change waits for a single-use link sent to
 * the NEW address (so a typo can't lock you out) and the OLD address is told about it. Without email
 * delivery there's no way to verify, so the change applies immediately after re-authentication.
 */
export async function requestEmailChange(ctx: AuthContext, raw: unknown) {
  const data = emailChangeSchema.parse(raw);
  const db = await getDb();
  const [u] = await db.select().from(users).where(and(eq(users.id, ctx.userId), isNull(users.deletedAt)));
  if (!u?.passwordHash) throw notFound("User");
  if (!(await verifyPassword(data.currentPassword, u.passwordHash))) {
    await recordAudit(ctx, { action: "auth.email_change", entityType: "user", entityId: u.id, status: "failure", newValue: { reason: "wrong_password" } });
    throw new AppError("validation_failed", "Current password is incorrect.", { fieldErrors: { currentPassword: ["Incorrect password"] } });
  }
  const { requireSecondFactorIfEnabled } = await import("./mfa");
  await requireSecondFactorIfEnabled(ctx, data.code, db);
  if (data.newEmail === u.email) throw new AppError("validation_failed", "That's already your sign-in email.", { fieldErrors: { newEmail: ["Same as current email"] } });
  await assertEmailFree(data.newEmail, u.id, db);

  if (!emailEnabled()) {
    await db.transaction(async (tx) => {
      await assertEmailFree(data.newEmail, u.id, tx);
      await tx.update(users).set({ email: data.newEmail }).where(eq(users.id, u.id));
      await tx.delete(emailChangeTokens).where(eq(emailChangeTokens.userId, u.id));
      await recordAudit(ctx, { action: "auth.email_change", entityType: "user", entityId: u.id, previousValue: { email: u.email }, newValue: { email: data.newEmail, verified: false } }, tx);
    });
    return { status: "changed" as const, email: data.newEmail };
  }

  const token = generateToken();
  await db.transaction(async (tx) => {
    await tx.delete(emailChangeTokens).where(and(eq(emailChangeTokens.userId, u.id), isNull(emailChangeTokens.usedAt)));
    await tx.insert(emailChangeTokens).values({ organizationId: u.organizationId, userId: u.id, newEmail: data.newEmail, tokenHash: hashToken(`email-change:${token}`), expiresAt: new Date(Date.now() + EMAIL_CHANGE_TTL_HOURS * 3600_000) });
    await queueEmail(
      u.organizationId,
      {
        to: data.newEmail,
        ...renderEmail({
          title: `Confirm your new ${APP_NAME_TOKEN} sign-in email`,
          body: `Confirm that you want to sign in to ${APP_NAME_TOKEN} with ${data.newEmail} instead of ${u.email}. The link works once and expires in ${EMAIL_CHANGE_TTL_HOURS} hours.`,
          link: absoluteLink(`/confirm-email?token=${encodeURIComponent(token)}`),
          linkLabel: "Confirm new email",
          footer: "If you didn't ask for this, ignore this email — nothing changes.",
        }),
      },
      tx,
    );
    await queueEmail(
      u.organizationId,
      {
        to: u.email,
        ...renderEmail({
          title: `Your ${APP_NAME_TOKEN} sign-in email is being changed`,
          body: `Someone signed in as you asked to change your sign-in email to ${data.newEmail}. It changes only after that address is confirmed. If this wasn't you, change your password now and tell your administrator.`,
          footer: "Sent for your account's security.",
        }),
      },
      tx,
    );
    await recordAudit(ctx, { action: "auth.email_change_request", entityType: "user", entityId: u.id, newValue: { newEmail: data.newEmail } }, tx);
  });
  return { status: "verification_sent" as const, pendingEmail: data.newEmail };
}

/** Confirm a pending email change from the link sent to the new address (works signed in or not). */
export async function confirmEmailChange(raw: unknown, meta: RequestMeta) {
  const { token } = emailConfirmSchema.parse(raw);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [t] = await tx
      .select()
      .from(emailChangeTokens)
      .where(and(eq(emailChangeTokens.tokenHash, hashToken(`email-change:${token}`)), isNull(emailChangeTokens.usedAt), gt(emailChangeTokens.expiresAt, new Date())))
      .for("update");
    if (!t) throw badRequest("This confirmation link is invalid or has expired. Request the change again from Account security.");
    const [u] = await tx.select().from(users).where(and(eq(users.id, t.userId), isNull(users.deletedAt)));
    if (!u || u.status === "deactivated") throw badRequest("This confirmation link is no longer valid.");
    await assertEmailFree(t.newEmail, u.id, tx);
    await tx.update(users).set({ email: t.newEmail }).where(eq(users.id, u.id));
    await tx.update(emailChangeTokens).set({ usedAt: new Date() }).where(eq(emailChangeTokens.id, t.id));
    await recordAudit({ organizationId: u.organizationId, userId: u.id, email: t.newEmail, ...meta }, { action: "auth.email_change", entityType: "user", entityId: u.id, previousValue: { email: u.email }, newValue: { email: t.newEmail, verified: true } }, tx);
    await notify({ organizationId: u.organizationId, userId: u.id, type: "account.email_changed", title: `Your sign-in email is now ${t.newEmail}`, link: "/account/security" }, tx);
    return { email: t.newEmail };
  });
}

/** Cancel a pending (unconfirmed) email change. */
export async function cancelEmailChange(ctx: AuthContext) {
  const db = await getDb();
  await db.delete(emailChangeTokens).where(and(eq(emailChangeTokens.userId, ctx.userId), isNull(emailChangeTokens.usedAt)));
}

// ── Sessions ────────────────────────────────────────────────────────────────────

export async function listMySessions(ctx: AuthContext) {
  const db = await getDb();
  const rows = await db
    .select({ id: sessions.id, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, ipAddress: sessions.ipAddress, userAgent: sessions.userAgent, mfaState: sessions.mfaState })
    .from(sessions)
    .where(and(eq(sessions.userId, ctx.userId), gt(sessions.expiresAt, new Date()), inArray(sessions.mfaState, ["none", "verified"])))
    .orderBy(desc(sessions.lastSeenAt));
  return rows.map((r) => ({ ...r, current: r.id === ctx.sessionId }));
}

export async function revokeMySession(ctx: AuthContext, id: string) {
  const db = await getDb();
  const rows = await db.delete(sessions).where(and(eq(sessions.id, id), eq(sessions.userId, ctx.userId))).returning({ id: sessions.id });
  if (!rows.length) throw notFound("Session");
  await recordAudit(ctx, { action: "auth.session_revoke", entityType: "session", entityId: id });
}

export async function revokeOtherSessions(ctx: AuthContext) {
  const db = await getDb();
  const rows = await db
    .delete(sessions)
    .where(ctx.sessionId ? and(eq(sessions.userId, ctx.userId), ne(sessions.id, ctx.sessionId)) : eq(sessions.userId, ctx.userId))
    .returning({ id: sessions.id });
  await recordAudit(ctx, { action: "auth.session_revoke_others", entityType: "user", entityId: ctx.userId, newValue: { count: rows.length } });
  return { revoked: rows.length };
}

export async function purgeAuthArtifacts() {
  const db = await getDb();
  await db.delete(passwordResetTokens).where(sql`${passwordResetTokens.expiresAt} < now() - interval '1 day'`);
  await db.delete(emailChangeTokens).where(sql`${emailChangeTokens.expiresAt} < now() - interval '1 day'`);
}
