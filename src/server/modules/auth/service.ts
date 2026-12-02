import "server-only";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { invitations, organizations, sessions, userRoles, users, type SessionMfaState } from "@/server/db/schema";
import { env } from "@/server/config/env";
import { getDummyHash, hashPassword, passwordPolicyError, verifyPassword } from "@/server/security/password";
import { generateToken, hashToken } from "@/server/security/tokens";
import { AppError, badRequest, conflict, validationFailed } from "@/server/http/errors";
import { recordAudit } from "@/server/modules/audit/service";
import { ensureSystemRoles, getSystemRoleId } from "@/server/modules/rbac/sync";
import type { AuthContext } from "@/server/auth/context";
import { slugify } from "@/lib/utils";

const MAX_FAILED_LOGINS = 10;
const LOCKOUT_MINUTES = 15;
const SESSION_REFRESH_INTERVAL_MS = 60 * 60 * 1000; // extend sliding expiry at most hourly

export interface RequestMeta {
  ip?: string | null;
  userAgent?: string | null;
}

const passwordSchema = z.string().superRefine((v, c) => {
  const err = passwordPolicyError(v);
  if (err) c.addIssue({ code: "custom", message: err });
});

export const setupSchema = z.object({
  organizationName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(1).max(120),
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(256),
});

export const signupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  password: passwordSchema,
});

export const acceptInviteSchema = z.object({
  token: z.string().min(20).max(200),
  name: z.string().trim().min(1).max(120),
  password: passwordSchema,
});

export async function isSetupComplete() {
  const db = await getDb();
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  return (row?.n ?? 0) > 0;
}

/** First-run bootstrap: creates the organization, system roles and the Super Administrator. */
export async function setupOrganization(input: z.input<typeof setupSchema>, meta: RequestMeta) {
  const data = setupSchema.parse(input);
  const db = await getDb();
  const result = await db.transaction(async (tx) => {
    // Serialise concurrent setup attempts and refuse if anyone exists already.
    await tx.execute(sql`select pg_advisory_xact_lock(424242)`);
    const [existing] = await tx.select({ n: sql<number>`count(*)::int` }).from(users);
    if ((existing?.n ?? 0) > 0) throw conflict("Setup has already been completed");
    const [org] = await tx
      .insert(organizations)
      .values({ name: data.organizationName, slug: slugify(data.organizationName) || "org" })
      .returning();
    await ensureSystemRoles(tx, org!.id);
    const [user] = await tx
      .insert(users)
      .values({
        organizationId: org!.id,
        email: data.email,
        name: data.name,
        passwordHash: await hashPassword(data.password),
        status: "active",
      })
      .returning();
    await tx.insert(userRoles).values({ userId: user!.id, roleId: await getSystemRoleId(tx, org!.id, "super_admin") });
    await recordAudit(
      { organizationId: org!.id, userId: user!.id, email: user!.email, ...meta },
      { action: "organization.setup", entityType: "organization", entityId: org!.id, newValue: { name: org!.name } },
      tx,
    );
    return { org: org!, user: user! };
  });
  const session = await createSession(result.user.id, meta);
  return { ...result, session };
}

/** Pending second-factor and forced-enrolment sessions are short-lived and never extended. */
const LIMITED_SESSION_MINUTES = { pending: 10, enroll_required: 30 } as const;

export async function createSession(userId: string, meta: RequestMeta, opts: { mfaState?: SessionMfaState } = {}) {
  const db = await getDb();
  const token = generateToken();
  const mfaState = opts.mfaState ?? "none";
  const limited = mfaState === "pending" || mfaState === "enroll_required" ? LIMITED_SESSION_MINUTES[mfaState] : null;
  const expiresAt = new Date(Date.now() + (limited ? limited * 60_000 : env().SESSION_TTL_HOURS * 3600_000));
  const [s] = await db
    .insert(sessions)
    .values({
      userId,
      tokenHash: hashToken(token),
      expiresAt,
      mfaState,
      ipAddress: meta.ip ?? null,
      userAgent: meta.userAgent?.slice(0, 512) ?? null,
    })
    .returning({ id: sessions.id });
  return { token, expiresAt, id: s!.id, mfaState };
}

export async function login(input: z.input<typeof loginSchema>, meta: RequestMeta) {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) throw validationFailed(z.flattenError(parsed.error), "Invalid email or password");
  const { email, password } = parsed.data;
  const db = await getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, email), isNull(users.deletedAt)));

  const invalid = new AppError("unauthenticated", "Invalid email or password");
  if (!user || !user.passwordHash) {
    await verifyPassword(password, await getDummyHash()); // equalise timing
    throw invalid;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError("rate_limited", "Too many failed attempts. Try again later.");
  }
  const ok = await verifyPassword(password, user.passwordHash);
  const audCtx = { organizationId: user.organizationId, userId: user.id, email: user.email, ...meta };
  if (!ok) {
    const failed = user.failedLoginCount + 1;
    await db
      .update(users)
      .set({
        failedLoginCount: failed >= MAX_FAILED_LOGINS ? 0 : failed,
        lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null,
      })
      .where(eq(users.id, user.id));
    await recordAudit(audCtx, {
      action: failed >= MAX_FAILED_LOGINS ? "auth.lockout" : "auth.login",
      entityType: "user",
      entityId: user.id,
      status: "failure",
    });
    throw invalid;
  }
  if (user.status === "pending") {
    throw new AppError("forbidden", "Your account is waiting for an administrator's approval. You can sign in once it's approved.");
  }
  if (user.status !== "active") throw invalid;
  await db
    .update(users)
    .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(users.id, user.id));
  const session = await createSession(user.id, meta);
  await recordAudit(audCtx, { action: "auth.login", entityType: "user", entityId: user.id });
  return { user, session };
}

/** Resolve a cookie token to an AuthContext. Returns null for missing/expired/revoked sessions. */
export async function validateSessionToken(token: string | undefined | null): Promise<AuthContext | null> {
  if (!token || token.length > 200) return null;
  const db = await getDb();
  const [row] = await db
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      lastSeenAt: sessions.lastSeenAt,
      mfaState: sessions.mfaState,
      ip: sessions.ipAddress,
      userAgent: sessions.userAgent,
      userId: users.id,
      organizationId: users.organizationId,
      email: users.email,
      name: users.name,
      status: users.status,
      deletedAt: users.deletedAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token)));
  if (!row) return null;
  const now = Date.now();
  if (row.expiresAt.getTime() <= now || row.status !== "active" || row.deletedAt) {
    await db.delete(sessions).where(eq(sessions.id, row.sessionId));
    return null;
  }
  const limited = row.mfaState === "pending" || row.mfaState === "enroll_required";
  if (!limited && now - row.lastSeenAt.getTime() > SESSION_REFRESH_INTERVAL_MS) {
    await db
      .update(sessions)
      .set({ lastSeenAt: new Date(now), expiresAt: new Date(now + env().SESSION_TTL_HOURS * 3600_000) })
      .where(eq(sessions.id, row.sessionId));
  }
  return {
    userId: row.userId,
    organizationId: row.organizationId,
    email: row.email,
    name: row.name,
    sessionId: row.sessionId,
    mfaState: row.mfaState,
  };
}

/** Fully signed in (password + second factor where applicable). */
export function isFullSession(ctx: AuthContext | null | undefined): ctx is AuthContext {
  return !!ctx && (ctx.mfaState === undefined || ctx.mfaState === "none" || ctx.mfaState === "verified");
}

export async function logout(token: string | undefined | null) {
  if (!token) return;
  const db = await getDb();
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

export async function revokeUserSessions(userId: string) {
  const db = await getDb();
  await db.delete(sessions).where(eq(sessions.userId, userId));
}

export async function purgeExpiredSessions() {
  const db = await getDb();
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
}

/** Look up a pending invitation (for rendering the accept page). */
export async function getInvitation(token: string) {
  const db = await getDb();
  const [row] = await db
    .select({
      id: invitations.id,
      email: users.email,
      name: users.name,
      orgName: organizations.name,
      userId: users.id,
    })
    .from(invitations)
    .innerJoin(users, eq(users.id, invitations.userId))
    .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
    .where(
      and(
        eq(invitations.tokenHash, hashToken(token)),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, new Date()),
        eq(users.status, "invited"),
      ),
    );
  return row ?? null;
}

export async function acceptInvitation(input: z.input<typeof acceptInviteSchema>, meta: RequestMeta) {
  const data = acceptInviteSchema.parse(input);
  const db = await getDb();
  const user = await db.transaction(async (tx) => {
    const [inv] = await tx
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.tokenHash, hashToken(data.token)),
          isNull(invitations.acceptedAt),
          gt(invitations.expiresAt, new Date()),
        ),
      )
      .for("update");
    if (!inv) throw badRequest("This invitation is invalid or has expired.");
    const [u] = await tx
      .update(users)
      .set({ name: data.name, passwordHash: await hashPassword(data.password), status: "active" })
      .where(and(eq(users.id, inv.userId), eq(users.status, "invited")))
      .returning();
    if (!u) throw badRequest("This invitation is no longer valid.");
    await tx.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, inv.id));
    await recordAudit(
      { organizationId: u.organizationId, userId: u.id, email: u.email, ...meta },
      { action: "member.invite_accepted", entityType: "user", entityId: u.id },
      tx,
    );
    return u;
  });
  const session = await createSession(user.id, meta);
  return { user, session };
}


export function selfSignupEnabled() {
  return env().SELF_SIGNUP !== "off";
}

/**
 * Self sign-up from the login page. Creates a `pending` account with no roles (it can't sign in or see
 * anything) and notifies everyone who can manage members. The response is the same whether or not the
 * email is already registered, so it can't be used to discover accounts.
 */
export async function requestSignup(input: z.input<typeof signupSchema>, meta: RequestMeta) {
  if (!selfSignupEnabled()) throw new AppError("forbidden", "Sign-up is turned off. Ask an administrator for an invitation.");
  const data = signupSchema.parse(input);
  const db = await getDb();
  const [org] = await db.select().from(organizations).orderBy(organizations.createdAt).limit(1);
  if (!org) throw badRequest("The organization hasn't been set up yet.");
  const passwordHash = await hashPassword(data.password); // always hash: equal timing for new and existing emails
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, data.email));
  if (existing) return { ok: true as const };
  const [user] = await db
    .insert(users)
    .values({ organizationId: org.id, email: data.email, name: data.name, passwordHash, status: "pending" })
    .onConflictDoNothing()
    .returning();
  if (!user) return { ok: true as const };
  await recordAudit(
    { organizationId: org.id, userId: user.id, email: user.email, ...meta },
    { action: "member.signup_request", entityType: "user", entityId: user.id, newValue: { email: user.email, name: user.name } },
  );
  const { notifyMemberManagers } = await import("@/server/modules/members/service");
  await notifyMemberManagers(org.id, {
    type: "member.signup_request",
    title: `${user.name} wants to join`,
    body: `${user.email} signed up and is waiting for approval. Open their profile to give them a role and approve, or reject.`,
    link: `/team/${user.id}`,
  });
  return { ok: true as const };
}
