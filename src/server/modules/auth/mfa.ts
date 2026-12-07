import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import QRCode from "qrcode";
import { getDb, type DbOrTx } from "@/server/db/client";
import { mfaRecoveryCodes, roles, sessions, userRoles, users } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { mfaEnforcement } from "@/server/config/env";
import { AppError, badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import { hashToken } from "@/server/security/tokens";
import { verifyPassword } from "@/server/security/password";
import { deleteSecret, getSecret, putSecret } from "@/server/security/vault";
import { recordAudit } from "@/server/modules/audit/service";
import { authorize } from "@/server/modules/rbac/access";
import { assertCanGrant, loadRoles } from "@/server/modules/rbac/roles";
import { createSession, type RequestMeta } from "./service";
import { getBranding } from "@/server/modules/branding/service";

/**
 * TOTP multi-factor authentication (RFC 6238: HMAC-SHA1, 30 s steps, 6 digits, ±1 step tolerance).
 * The seed is stored AES-GCM encrypted in the RLS-protected secret vault; the last accepted step is
 * recorded so a code can't be replayed. Ten single-use recovery codes are stored as keyed hashes.
 */

const STEP_SECONDS = 30;
const DIGITS = 6;
const WINDOW = 1;
const MAX_FAILED = 5;
const RECOVERY_CODES = 10;
export const MFA_ROLE_KEYS = ["super_admin", "admin"] as const;

// ── TOTP primitives ─────────────────────────────────────────────────────────────

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error("Invalid base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totpAt(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", base32Decode(secretB32)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const bin = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return String(bin % 10 ** DIGITS).padStart(DIGITS, "0");
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

/** Returns the matching step, or null. Rejects steps at or before `lastStep` (replay protection). */
export function matchTotp(secretB32: string, code: string, lastStep: number | null, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = currentStep(now);
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const s = step + d;
    if (lastStep !== null && s <= lastStep) continue;
    const expected = Buffer.from(totpAt(secretB32, s));
    if (timingSafeEqual(expected, Buffer.from(code))) return s;
  }
  return null;
}

// ── Policy ──────────────────────────────────────────────────────────────────────

/** Whether this user must use MFA (MFA_ENFORCEMENT: admins → org-wide Super Administrator/Administrator). */
export async function mfaRequiredFor(userId: string, db?: DbOrTx): Promise<boolean> {
  const mode = mfaEnforcement();
  if (mode === "off") return false;
  if (mode === "all") return true;
  const d = db ?? (await getDb());
  const [row] = await d
    .select({ n: sql<number>`count(*)::int` })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(userRoles.userId, userId), isNull(userRoles.companyId), inArray(roles.key, [...MFA_ROLE_KEYS])));
  return (row?.n ?? 0) > 0;
}

const codeSchema = z.object({ code: z.string().trim().min(6).max(32) });
const disableSchema = z.object({ password: z.string().min(1).max(256), code: z.string().trim().min(6).max(32) });

function normalizeRecovery(code: string) {
  return code.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function newRecoveryCode() {
  const raw = base32Encode(randomBytes(7)).toLowerCase().slice(0, 10);
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

async function loadUser(userId: string, db: DbOrTx) {
  const [u] = await db.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
  if (!u) throw notFound("User");
  return u;
}

async function issueRecoveryCodes(userId: string, db: DbOrTx) {
  const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
  await db.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
  await db.insert(mfaRecoveryCodes).values(codes.map((c) => ({ userId, codeHash: hashToken(`mfa-rc:${normalizeRecovery(c)}`) })));
  return codes;
}

/**
 * Check a TOTP or recovery code for a user with MFA enabled. On success records the step (or burns the
 * recovery code) and resets the failure counter. Returns how it was verified.
 */
async function checkSecondFactor(user: typeof users.$inferSelect, rawCode: string, db: DbOrTx): Promise<"totp" | "recovery" | null> {
  const code = rawCode.replace(/\s/g, "");
  if (/^\d{6}$/.test(code)) {
    const secret = await getSecret({ organizationId: user.organizationId, ownerType: "user_mfa", ownerId: user.id }, db);
    if (!secret) return null;
    const step = matchTotp(secret, code, user.mfaLastStep);
    if (step === null) return null;
    // Conditional update: two concurrent requests can't both accept the same step.
    const ok = await db
      .update(users)
      .set({ mfaLastStep: step, mfaFailedCount: 0 })
      .where(and(eq(users.id, user.id), sql`coalesce(${users.mfaLastStep}, -1) < ${step}`))
      .returning({ id: users.id });
    return ok.length ? "totp" : null;
  }
  const hash = hashToken(`mfa-rc:${normalizeRecovery(code)}`);
  const used = await db
    .update(mfaRecoveryCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(mfaRecoveryCodes.userId, user.id), eq(mfaRecoveryCodes.codeHash, hash), isNull(mfaRecoveryCodes.usedAt)))
    .returning({ id: mfaRecoveryCodes.id });
  if (!used.length) return null;
  await db.update(users).set({ mfaFailedCount: 0 }).where(eq(users.id, user.id));
  return "recovery";
}

async function recordFailure(user: typeof users.$inferSelect, ctx: AuthContext, db: DbOrTx) {
  const failed = user.mfaFailedCount + 1;
  await db.update(users).set({ mfaFailedCount: failed >= MAX_FAILED ? 0 : failed }).where(eq(users.id, user.id));
  await recordAudit(ctx, { action: "auth.mfa_verify", entityType: "user", entityId: user.id, status: "failure", newValue: { attempt: failed } }, db);
  return failed >= MAX_FAILED;
}

/**
 * Re-authentication helper for sensitive account changes: when the user has MFA on, require a valid
 * TOTP or recovery code (same replay protection and failure counting as sign-in). No-op without MFA.
 */
export async function requireSecondFactorIfEnabled(ctx: AuthContext, code: string | undefined, db: DbOrTx) {
  const u = await loadUser(ctx.userId, db);
  if (!u.mfaEnabledAt) return;
  if (!code || !(await checkSecondFactor(u, code, db))) {
    if (code) await recordFailure(u, ctx, db);
    throw new AppError("validation_failed", "Enter a current code from your authenticator app.", { fieldErrors: { code: ["Code required"] } });
  }
}

// ── Status & enrolment ──────────────────────────────────────────────────────────

export async function getMfaStatus(ctx: AuthContext) {
  const db = await getDb();
  const u = await loadUser(ctx.userId, db);
  const [rc] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(mfaRecoveryCodes)
    .where(and(eq(mfaRecoveryCodes.userId, u.id), isNull(mfaRecoveryCodes.usedAt)));
  return {
    enabled: !!u.mfaEnabledAt,
    enabledAt: u.mfaEnabledAt,
    required: await mfaRequiredFor(u.id, db),
    enforcement: mfaEnforcement(),
    recoveryCodesRemaining: u.mfaEnabledAt ? (rc?.n ?? 0) : 0,
  };
}

/** Start (or restart) enrolment: a fresh seed is stored as pending until a valid code confirms it. */
export async function startMfaEnrollment(ctx: AuthContext) {
  const db = await getDb();
  const u = await loadUser(ctx.userId, db);
  if (u.mfaEnabledAt) throw conflict("Two-step verification is already on. Turn it off first to set up a new device.");
  const secret = base32Encode(randomBytes(20));
  await putSecret({ organizationId: u.organizationId, ownerType: "user_mfa_pending", ownerId: u.id }, secret, db);
  // The authenticator app shows the branded app and company names (Settings → Branding).
  const brand = await getBranding(u.organizationId);
  const issuer = brand.appName.replace(/:/g, " ");
  const label = encodeURIComponent(`${issuer} (${brand.companyName.replace(/:/g, " ")}):${u.email}`);
  const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
  const qrSvg = await QRCode.toString(otpauthUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { secret, otpauthUrl, qrDataUrl: `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString("base64")}` };
}

/**
 * Confirm enrolment with a code from the app. Returns the recovery codes (shown once). When the current
 * session was waiting for enrolment, the caller rotates it into a fully verified session.
 */
export async function confirmMfaEnrollment(ctx: AuthContext, raw: unknown) {
  const { code } = codeSchema.parse(raw);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const u = await loadUser(ctx.userId, tx);
    if (u.mfaEnabledAt) throw conflict("Two-step verification is already on.");
    const pending = await getSecret({ organizationId: u.organizationId, ownerType: "user_mfa_pending", ownerId: u.id }, tx);
    if (!pending) throw badRequest("Start the setup again — no pending authenticator was found.");
    const step = matchTotp(pending, code.replace(/\s/g, ""), null);
    if (step === null) throw new AppError("validation_failed", "That code isn't valid. Check the time on your phone and try the newest code.", { fieldErrors: { code: ["Invalid code"] } });
    await putSecret({ organizationId: u.organizationId, ownerType: "user_mfa", ownerId: u.id }, pending, tx);
    await deleteSecret({ organizationId: u.organizationId, ownerType: "user_mfa_pending", ownerId: u.id }, tx);
    await tx.update(users).set({ mfaEnabledAt: new Date(), mfaLastStep: step, mfaFailedCount: 0 }).where(eq(users.id, u.id));
    const recoveryCodes = await issueRecoveryCodes(u.id, tx);
    // Other sessions were opened without the second factor: sign them out.
    if (ctx.sessionId) await tx.delete(sessions).where(and(eq(sessions.userId, u.id), sql`${sessions.id} <> ${ctx.sessionId}`));
    await recordAudit(ctx, { action: "auth.mfa_enable", entityType: "user", entityId: u.id }, tx);
    return { recoveryCodes };
  });
}

/** Second step of sign-in. Consumes the pending session and returns a new, verified one (no fixation). */
export async function verifyLoginMfa(ctx: AuthContext, raw: unknown, meta: RequestMeta) {
  const { code } = codeSchema.parse(raw);
  if (ctx.mfaState !== "pending" || !ctx.sessionId) throw new AppError("unauthenticated", "Sign in again.");
  const db = await getDb();
  const u = await loadUser(ctx.userId, db);
  if (!u.mfaEnabledAt || u.status !== "active") throw new AppError("unauthenticated", "Sign in again.");
  const how = await checkSecondFactor(u, code, db);
  if (!how) {
    const locked = await recordFailure(u, ctx, db);
    if (locked) {
      await db.delete(sessions).where(eq(sessions.id, ctx.sessionId));
      throw new AppError("unauthenticated", "Too many incorrect codes. Sign in again.");
    }
    throw new AppError("validation_failed", "That code isn't valid.", { fieldErrors: { code: ["Invalid code"] } });
  }
  await db.delete(sessions).where(eq(sessions.id, ctx.sessionId));
  const session = await createSession(u.id, meta, { mfaState: "verified" });
  await recordAudit(ctx, { action: "auth.mfa_verify", entityType: "user", entityId: u.id, newValue: { method: how } });
  return { session, method: how };
}

export async function disableMfa(ctx: AuthContext, raw: unknown) {
  const data = disableSchema.parse(raw);
  const db = await getDb();
  const u = await loadUser(ctx.userId, db);
  if (!u.mfaEnabledAt) throw badRequest("Two-step verification is not on.");
  if (await mfaRequiredFor(u.id, db)) throw forbidden("Your role requires two-step verification, so it can't be turned off.");
  if (!u.passwordHash || !(await verifyPassword(data.password, u.passwordHash))) {
    throw new AppError("validation_failed", "Incorrect password.", { fieldErrors: { password: ["Incorrect password"] } });
  }
  if (!(await checkSecondFactor(u, data.code, db))) {
    await recordFailure(u, ctx, db);
    throw new AppError("validation_failed", "That code isn't valid.", { fieldErrors: { code: ["Invalid code"] } });
  }
  await clearMfa(u.id, u.organizationId, db);
  await recordAudit(ctx, { action: "auth.mfa_disable", entityType: "user", entityId: u.id });
}

export async function regenerateRecoveryCodes(ctx: AuthContext, raw: unknown) {
  const { code } = codeSchema.parse(raw);
  const db = await getDb();
  const u = await loadUser(ctx.userId, db);
  if (!u.mfaEnabledAt) throw badRequest("Two-step verification is not on.");
  if ((await checkSecondFactor(u, code, db)) !== "totp") {
    await recordFailure(u, ctx, db);
    throw new AppError("validation_failed", "Enter a current code from your authenticator app.", { fieldErrors: { code: ["Invalid code"] } });
  }
  const recoveryCodes = await issueRecoveryCodes(u.id, db);
  await recordAudit(ctx, { action: "auth.mfa_recovery_regenerate", entityType: "user", entityId: u.id });
  return { recoveryCodes };
}

async function clearMfa(userId: string, organizationId: string, db: DbOrTx) {
  await db.update(users).set({ mfaEnabledAt: null, mfaLastStep: null, mfaFailedCount: 0 }).where(eq(users.id, userId));
  await db.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
  await deleteSecret({ organizationId, ownerType: "user_mfa", ownerId: userId }, db);
  await deleteSecret({ organizationId, ownerType: "user_mfa_pending", ownerId: userId }, db);
}

/**
 * Admin reset for a member who lost their device: clears MFA and signs them out everywhere. Requires
 * members.manage and the same "can't act on someone with more permissions" rule as member edits.
 */
export async function resetMemberMfa(ctx: AuthContext, userId: string) {
  const actor = await authorize(ctx, "members.manage");
  if (userId === ctx.userId) throw badRequest("Use your own security settings to change your two-step verification.");
  const db = await getDb();
  const [u] = await db.select().from(users).where(and(eq(users.id, userId), eq(users.organizationId, ctx.organizationId), isNull(users.deletedAt)));
  if (!u) throw notFound("Member");
  const current = await db.select({ id: userRoles.roleId }).from(userRoles).where(and(eq(userRoles.userId, userId), isNull(userRoles.companyId)));
  assertCanGrant(actor, await loadRoles(db, ctx.organizationId, current.map((r) => r.id)));
  await db.transaction(async (tx) => {
    await clearMfa(u.id, u.organizationId, tx);
    await tx.delete(sessions).where(eq(sessions.userId, u.id));
    await recordAudit(ctx, { action: "member.mfa_reset", entityType: "user", entityId: u.id, previousValue: { mfaEnabled: !!u.mfaEnabledAt } }, tx);
  });
}
