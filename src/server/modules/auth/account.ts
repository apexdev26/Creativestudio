import "server-only";
import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { passwordResetTokens, sessions, users } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { AppError, badRequest, notFound } from "@/server/http/errors";
import { hashPassword, passwordPolicyError, verifyPassword } from "@/server/security/password";
import { generateToken, hashToken } from "@/server/security/tokens";
import { recordAudit } from "@/server/modules/audit/service";
import { absoluteLink, emailEnabled, queueEmail, renderEmail } from "@/server/modules/email/service";
import type { RequestMeta } from "./service";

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
          title: "Reset your Apex Ads password",
          body: `Someone (hopefully you) asked to reset the password for ${u.email}. The link works once and expires in ${RESET_TTL_MINUTES} minutes. If you didn't ask for this, ignore this email — your password stays the same.`,
          link,
          linkLabel: "Choose a new password",
          footer: "Sent because a password reset was requested for your Apex Ads account.",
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
}
