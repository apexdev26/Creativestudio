import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { addMember, bootstrapOrg, ctxOf, freshDb, PASSWORD } from "./helpers";
import type { Db } from "@/server/db/client";
import { rlsStatus } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { resetEnvCache } from "@/server/config/env";
import { aiGenerationJobs, campaigns, metaAdAccounts, metaConnections, organizations, secretVault, sessions, users } from "@/server/db/schema";
import { base32Decode, base32Encode, confirmMfaEnrollment, currentStep, disableMfa, getMfaStatus, matchTotp, regenerateRecoveryCodes, resetMemberMfa, startMfaEnrollment, totpAt, verifyLoginMfa } from "@/server/modules/auth/mfa";
import { login, validateSessionToken } from "@/server/modules/auth/service";
import { changePassword, listMySessions, requestPasswordReset, resetPassword, revokeMySession, revokeOtherSessions } from "@/server/modules/auth/account";
import { setEmailSender } from "@/server/modules/email/service";
import { runWorkerOnce } from "@/server/modules/ai/jobs";
import { deleteSecret, getSecret, putSecret, withOrgScope } from "@/server/security/vault";
import { decryptSecret, encryptSecret } from "@/server/security/crypto";
import { rotateSecrets } from "@/server/security/rotation";
import { checkRateLimitDatabase, checkRateLimitMemory, resetRateLimits } from "@/server/http/rate-limit";
import { clientIp } from "@/server/auth/session";
import { safeNextPath } from "@/lib/safe-redirect";
import { buildSentryEnvelope, parseDsn, reportError, scrub, setErrorTransport } from "@/server/observability";
import { createCompany, updateCompany } from "@/server/modules/companies/service";
import { assignCompany, getMember } from "@/server/modules/members/service";
import { createRole } from "@/server/modules/rbac/roles";
import { getSystemRoleId } from "@/server/modules/rbac/sync";
import { exportCampaignsCsv, listCampaigns } from "@/server/modules/meta/queries";
import { getOverview } from "@/server/modules/dashboard/service";
import { buildPageCsp } from "@/proxy";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

let db: Db;
let owner: AuthContext;

beforeEach(async () => {
  db = await freshDb();
  delete process.env.MFA_ENFORCEMENT;
  resetEnvCache();
  ({ owner } = await bootstrapOrg());
});

afterEach(() => {
  delete process.env.MFA_ENFORCEMENT;
  delete process.env.ENCRYPTION_KEY_PREVIOUS;
  resetEnvCache();
  setEmailSender(undefined);
  setErrorTransport(undefined);
});

/** Enrol `ctx` in MFA, returning the seed and recovery codes. */
async function enrol(ctx: AuthContext) {
  const { secret, otpauthUrl, qrDataUrl } = await startMfaEnrollment(ctx);
  expect(otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
  expect(qrDataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
  const { recoveryCodes } = await confirmMfaEnrollment(ctx, { code: totpAt(secret, currentStep()) });
  return { secret, recoveryCodes };
}

describe("TOTP", () => {
  it("matches the RFC 6238 SHA-1 test vector and base32 round-trips", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode(secret).toString()).toBe("12345678901234567890");
    expect(totpAt(secret, Math.floor(59 / 30))).toBe("287082"); // RFC: 94287082 (8 digits)
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe("081804"); // RFC: 07081804
  });

  it("accepts ±1 step, rejects replays and malformed codes", () => {
    const secret = base32Encode(randomBytes(20));
    const now = Date.now();
    const s = currentStep(now);
    expect(matchTotp(secret, totpAt(secret, s), null, now)).toBe(s);
    expect(matchTotp(secret, totpAt(secret, s + 1), null, now)).toBe(s + 1);
    expect(matchTotp(secret, totpAt(secret, s + 3), null, now)).toBeNull();
    expect(matchTotp(secret, totpAt(secret, s), s, now)).toBeNull(); // already used
    expect(matchTotp(secret, "12a456", null, now)).toBeNull();
  });
});

describe("MFA enrolment and sign-in", () => {
  it("enrols, then requires a fresh code at sign-in (no replay) and rotates the session", async () => {
    const { secret, recoveryCodes } = await enrol(owner);
    expect(recoveryCodes).toHaveLength(10);
    expect((await getMfaStatus(owner)).enabled).toBe(true);
    // The seed is in the RLS vault, encrypted.
    const vault = await withOrgScope(owner.organizationId, (tx) => tx.select().from(secretVault).where(eq(secretVault.ownerType, "user_mfa")));
    expect(vault).toHaveLength(1);
    expect(vault[0]!.ciphertext).not.toContain(secret);

    const { session } = await login({ email: owner.email, password: PASSWORD }, {});
    expect(session.mfaState).toBe("pending");
    const pending = (await validateSessionToken(session.token))!;
    expect(pending.mfaState).toBe("pending");
    // The code used for enrolment can't be replayed.
    await expect(verifyLoginMfa(pending, { code: totpAt(secret, currentStep()) }, {})).rejects.toMatchObject({ code: "validation_failed" });
    const ok = await verifyLoginMfa(pending, { code: totpAt(secret, currentStep() + 1) }, {});
    expect(ok.method).toBe("totp");
    expect(await validateSessionToken(session.token)).toBeNull(); // pending session consumed
    expect((await validateSessionToken(ok.session.token))!.mfaState).toBe("verified");
  });

  it("recovery codes work once; five wrong codes end the pending session", async () => {
    const { recoveryCodes } = await enrol(owner);
    const s1 = (await login({ email: owner.email, password: PASSWORD }, {})).session;
    const p1 = (await validateSessionToken(s1.token))!;
    expect((await verifyLoginMfa(p1, { code: recoveryCodes[0]!.toUpperCase() }, {})).method).toBe("recovery");
    const s2 = (await login({ email: owner.email, password: PASSWORD }, {})).session;
    const p2 = (await validateSessionToken(s2.token))!;
    await expect(verifyLoginMfa(p2, { code: recoveryCodes[0]! }, {})).rejects.toMatchObject({ code: "validation_failed" });
    for (let i = 0; i < 3; i++) await expect(verifyLoginMfa(p2, { code: "000000" }, {})).rejects.toMatchObject({ code: "validation_failed" });
    await expect(verifyLoginMfa(p2, { code: "000000" }, {})).rejects.toMatchObject({ code: "unauthenticated" });
    expect(await validateSessionToken(s2.token)).toBeNull();
  });

  it("enforces enrolment for admins, blocks disabling, and lets an admin reset a member", async () => {
    process.env.MFA_ENFORCEMENT = "admins";
    resetEnvCache();
    const viewer = await addMember(db, owner, "viewer@example.test", "viewer");
    const admin = await addMember(db, owner, "admin@example.test", "admin");
    expect((await login({ email: viewer.email, password: PASSWORD }, {})).session.mfaState).toBe("none");
    const adminLogin = await login({ email: admin.email, password: PASSWORD }, {});
    expect(adminLogin.session.mfaState).toBe("enroll_required");

    // API routes refuse half-signed-in sessions except the enrolment endpoints.
    const cookie = `apex_session=${adminLogin.session.token}`;
    const mk = (path: string, method = "GET") => new NextRequest(`http://localhost:3000${path}`, { method, headers: { host: "localhost:3000", origin: "http://localhost:3000", cookie } });
    const none = { params: Promise.resolve({} as Record<string, never>) };
    const companiesRes = await (await import("@/app/api/companies/route")).GET(mk("/api/companies"), none);
    expect(companiesRes.status).toBe(403);
    expect((await companiesRes.json()).error.code).toBe("mfa_enrollment_required");
    expect((await (await import("@/app/api/me/security/route")).GET(mk("/api/me/security"), none)).status).toBe(200);

    const adminCtx = { ...admin, sessionId: adminLogin.session.id };
    const { secret } = await enrol(adminCtx);
    await expect(disableMfa(adminCtx, { password: PASSWORD, code: totpAt(secret, currentStep() + 1) })).rejects.toMatchObject({ code: "forbidden" });
    // Admin can't reset the Super Administrator (holds more permissions); the owner can reset the admin.
    await enrol(owner);
    await expect(resetMemberMfa(admin, owner.userId)).rejects.toMatchObject({ code: "forbidden" });
    await resetMemberMfa(owner, admin.userId);
    expect((await getMember(owner, admin.userId)).mfaEnabled).toBe(false);
    expect(await db.select().from(sessions).where(eq(sessions.userId, admin.userId))).toHaveLength(0);
    expect(await getSecret({ organizationId: owner.organizationId, ownerType: "user_mfa", ownerId: admin.userId })).toBeNull();
  });

  it("disabling needs password + code; new recovery codes need a TOTP code", async () => {
    const { secret } = await enrol(owner);
    await expect(disableMfa(owner, { password: "wrong-password-1", code: totpAt(secret, currentStep() + 1) })).rejects.toMatchObject({ code: "validation_failed" });
    await expect(regenerateRecoveryCodes(owner, { code: "abcde-fghij" })).rejects.toMatchObject({ code: "validation_failed" });
    const { recoveryCodes } = await regenerateRecoveryCodes(owner, { code: totpAt(secret, currentStep() + 1) });
    expect(recoveryCodes).toHaveLength(10);
    // Step +1 is used now: disabling with the same code is a replay.
    await expect(disableMfa(owner, { password: PASSWORD, code: totpAt(secret, currentStep() + 1) })).rejects.toMatchObject({ code: "validation_failed" });
    await disableMfa(owner, { password: PASSWORD, code: recoveryCodes[0]! });
    expect((await getMfaStatus(owner)).enabled).toBe(false);
  });
});

describe("password change, reset and sessions", () => {
  it("change password checks the current one and signs out other sessions", async () => {
    const a = await login({ email: owner.email, password: PASSWORD }, { userAgent: "A" });
    const b = await login({ email: owner.email, password: PASSWORD }, { userAgent: "B" });
    const ctx = { ...owner, sessionId: a.session.id };
    await expect(changePassword(ctx, { currentPassword: "nope-nope-123", newPassword: "AnotherGood99pass" })).rejects.toMatchObject({ code: "validation_failed" });
    await changePassword(ctx, { currentPassword: PASSWORD, newPassword: "AnotherGood99pass" });
    expect(await validateSessionToken(a.session.token)).not.toBeNull();
    expect(await validateSessionToken(b.session.token)).toBeNull();
    await expect(login({ email: owner.email, password: PASSWORD }, {})).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("reset links: no enumeration, single use, sign out everywhere", async () => {
    const sent: { to: string; text: string }[] = [];
    setEmailSender(async (m) => void sent.push({ to: m.to, text: m.text }));
    const existing = await login({ email: owner.email, password: PASSWORD }, {});
    expect(await requestPasswordReset({ email: "nobody@example.test" }, {})).toEqual({ emailEnabled: true });
    await requestPasswordReset({ email: owner.email.toUpperCase() }, { ip: "203.0.113.9" });
    while (await runWorkerOnce("t", 5)) {
      /* deliver queued email */
    }
    expect(sent.map((s) => s.to)).toEqual([owner.email]);
    const token = new URL(sent[0]!.text.match(/https?:\/\/\S+/)![0]).searchParams.get("token")!;
    await expect(resetPassword({ token, password: "short" }, {})).rejects.toMatchObject({ name: "ZodError" });
    await resetPassword({ token, password: "ResetWorks2026ok" }, {});
    await expect(resetPassword({ token, password: "ResetWorks2026ok" }, {})).rejects.toMatchObject({ code: "bad_request" });
    expect(await validateSessionToken(existing.session.token)).toBeNull();
    expect((await login({ email: owner.email, password: "ResetWorks2026ok" }, {})).session.mfaState).toBe("none");
  });

  it("lists own sessions and only revokes own sessions", async () => {
    const a = await login({ email: owner.email, password: PASSWORD }, { userAgent: "Chrome" });
    const b = await login({ email: owner.email, password: PASSWORD }, { userAgent: "Firefox" });
    const other = await addMember(db, owner, "x@example.test", "viewer");
    const o = await login({ email: other.email, password: PASSWORD }, {});
    const ctx = { ...owner, sessionId: a.session.id };
    const list = await listMySessions(ctx);
    expect(list.find((s) => s.id === a.session.id)!.current).toBe(true);
    expect(list.some((s) => s.id === o.session.id)).toBe(false);
    await expect(revokeMySession(ctx, o.session.id)).rejects.toMatchObject({ code: "not_found" });
    await revokeMySession(ctx, b.session.id);
    expect(await validateSessionToken(b.session.token)).toBeNull();
    expect((await revokeOtherSessions(ctx)).revoked).toBeGreaterThanOrEqual(0);
    expect(await validateSessionToken(a.session.token)).not.toBeNull();
  });
});

describe("secret vault (Row-Level Security)", () => {
  it("is enforced for the app role and isolates organizations", async () => {
    expect((await rlsStatus(db)).enforced).toBe(true);
    const [other] = await db.insert(organizations).values({ name: "Rival", slug: "rival" }).returning();
    const id = crypto.randomUUID();
    await putSecret({ organizationId: owner.organizationId, ownerType: "meta_connection", ownerId: id }, "TOKEN-A");
    expect(await db.select().from(secretVault)).toHaveLength(0); // invisible without the org scope
    expect(await withOrgScope(other!.id, (tx) => tx.select().from(secretVault))).toHaveLength(0);
    expect(await getSecret({ organizationId: other!.id, ownerType: "meta_connection", ownerId: id })).toBeNull();
    expect(await getSecret({ organizationId: owner.organizationId, ownerType: "meta_connection", ownerId: id })).toBe("TOKEN-A");
    // Writing a row for another organization from this org's scope is rejected by the policy.
    await expect(
      withOrgScope(owner.organizationId, (tx) => tx.insert(secretVault).values({ organizationId: other!.id, ownerType: "ai_provider", ownerId: crypto.randomUUID(), ciphertext: "x" })),
    ).rejects.toThrow();
    await expect(withOrgScope("not-a-uuid", async () => 1)).rejects.toThrow();
    await deleteSecret({ organizationId: owner.organizationId, ownerType: "meta_connection", ownerId: id });
    expect(await getSecret({ organizationId: owner.organizationId, ownerType: "meta_connection", ownerId: id })).toBeNull();
  });

  it("rotates every stored secret from the previous key to the new key", async () => {
    const id = crypto.randomUUID();
    await putSecret({ organizationId: owner.organizationId, ownerType: "meta_connection", ownerId: id }, "ROTATE-ME");
    const sent: string[] = [];
    setEmailSender(async (m) => void sent.push(m.text));
    await requestPasswordReset({ email: owner.email }, {}); // queues an encrypted email job
    const oldKey = process.env.ENCRYPTION_KEY!;
    process.env.ENCRYPTION_KEY_PREVIOUS = oldKey;
    process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
    resetEnvCache();
    try {
      expect(await getSecret({ organizationId: owner.organizationId, ownerType: "meta_connection", ownerId: id })).toBe("ROTATE-ME"); // fallback works
      const dry = await rotateSecrets({ dryRun: true });
      expect(dry.vaultReencrypted).toBe(1);
      const r = await rotateSecrets();
      expect(r).toMatchObject({ vaultReencrypted: 1, emailJobsReencrypted: 1, failures: [] });
      expect((await rotateSecrets()).vaultReencrypted).toBe(0); // idempotent
      delete process.env.ENCRYPTION_KEY_PREVIOUS;
      resetEnvCache();
      expect(await getSecret({ organizationId: owner.organizationId, ownerType: "meta_connection", ownerId: id })).toBe("ROTATE-ME");
      while (await runWorkerOnce("t", 5)) {
        /* the queued email still decrypts with the new key */
      }
      expect(sent).toHaveLength(1);
      expect((await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.jobType, "email.send")))[0]!.status).toBe("completed");
    } finally {
      process.env.ENCRYPTION_KEY = oldKey;
      delete process.env.ENCRYPTION_KEY_PREVIOUS;
      resetEnvCache();
    }
  });

  it("decryption fails closed with the wrong key or AAD", () => {
    const c = encryptSecret("value", "aad-1");
    expect(decryptSecret(c, "aad-1")).toBe("value");
    expect(() => decryptSecret(c, "aad-2")).toThrow();
  });
});

describe("rate limiting & client IP", () => {
  it("memory store evicts least-recently-used keys instead of clearing all limits", () => {
    resetRateLimits();
    const rule = { name: "t", limit: 2, windowMs: 60_000 };
    expect(checkRateLimitMemory(rule, "victim").ok).toBe(true);
    expect(checkRateLimitMemory(rule, "victim").ok).toBe(true);
    for (let i = 0; i < 1000; i++) checkRateLimitMemory(rule, `spam-${i}`);
    expect(checkRateLimitMemory(rule, "victim").ok).toBe(false);
  });

  it("database store shares counters across instances", async () => {
    const rule = { name: "db-test", limit: 3, windowMs: 60_000 };
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await checkRateLimitDatabase(rule, "203.0.113.7")).ok);
    expect(results).toEqual([true, true, true, false]);
    expect((await checkRateLimitDatabase(rule, "203.0.113.8")).ok).toBe(true);
  });

  it("only trusts the proxy-appended X-Forwarded-For hop", () => {
    const h = (v: Record<string, string>) => new Headers(v);
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6, 198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIp(h({ "x-forwarded-for": "not-an-ip" }))).toBeNull();
    process.env.TRUSTED_PROXY_HOPS = "0";
    resetEnvCache();
    try {
      expect(clientIp(h({ "x-forwarded-for": "6.6.6.6" }))).toBeNull();
    } finally {
      delete process.env.TRUSTED_PROXY_HOPS;
      resetEnvCache();
    }
  });
});

describe("web hardening helpers", () => {
  it("safeNextPath rejects off-site and backslash redirects", () => {
    expect(safeNextPath("/campaigns?x=1")).toBe("/campaigns?x=1");
    for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "/\t/evil.com", "javascript:alert(1)", "", undefined]) expect(safeNextPath(bad as string)).toBe("/dashboard");
  });

  it("page CSP uses a nonce and no unsafe-inline scripts", () => {
    const csp = buildPageCsp("abc123==");
    const script = csp.split(";").find((d) => d.trim().startsWith("script-src"))!;
    expect(script).toContain("'nonce-abc123=='");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("unsafe-inline");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("scrubs secrets/PII and builds Sentry envelopes without them", async () => {
    const s = scrub({ password: "p", nested: { apiKey: "k", note: "mail owner@example.com token=abcdef Bearer xyz.abc" }, list: ["x".repeat(40)] }) as Record<string, unknown>;
    expect(JSON.stringify(s)).not.toMatch(/owner@example.com|abcdef|xyz\.abc|xxxxxxxx/);
    expect(s.password).toBe("[redacted]");
    expect(parseDsn("https://pub123@o1.ingest.sentry.io/4507")).toEqual({ endpoint: "https://o1.ingest.sentry.io/api/4507/envelope/", publicKey: "pub123" });
    expect(parseDsn("http://k@host/1")).toBeNull();
    const env = buildSentryEnvelope(new Error("failed for owner@example.com with token=SECRET123"), { source: "api", userId: "u1" }, "https://k@h/1");
    expect(env.body).not.toContain("owner@example.com");
    expect(env.body).not.toContain("SECRET123");
    const posted: { endpoint: string; headers: Record<string, string> }[] = [];
    setErrorTransport(async (endpoint, headers) => void posted.push({ endpoint, headers }));
    process.env.SENTRY_DSN = "https://pub123@o1.ingest.sentry.io/4507";
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(reportError(new Error("boom"), { source: "job" })).toMatch(/^[0-9a-f]{32}$/);
    } finally {
      delete process.env.SENTRY_DSN;
      spy.mockRestore();
    }
    expect(posted[0]!.endpoint).toBe("https://o1.ingest.sentry.io/api/4507/envelope/");
    expect(posted[0]!.headers["X-Sentry-Auth"]).toContain("sentry_key=pub123");
  });
});

describe("security review fixes", () => {
  async function seedCampaign(companyId: string, metaId: string, connectionId: string, act: string) {
    const [acct] = await db.insert(metaAdAccounts).values({ organizationId: owner.organizationId, connectionId, companyId, actId: act, name: `Acct ${act}`, currency: "USD", accountStatus: 1 }).returning();
    await db.insert(campaigns).values({ organizationId: owner.organizationId, companyId, adAccountId: acct!.id, metaCampaignId: metaId, name: `Campaign ${metaId}`, objective: "OUTCOME_LEADS", status: "ACTIVE" });
  }

  it("lists, exports and dashboards follow the permission, not just membership", async () => {
    const a = await createCompany(owner, { name: "Company A" });
    const b = await createCompany(owner, { name: "Company B" });
    const [conn] = await db.insert(metaConnections).values({ organizationId: owner.organizationId, connectionType: "system_user", metaUserId: "u1", tokenLast4: "0000" }).returning();
    await seedCampaign(a.id, "ca", conn!.id, "act_1");
    await seedCampaign(b.id, "cb", conn!.id, "act_2");
    const base = await createRole(owner, { name: "Directory only", permissions: ["companies.view"] });
    const creativesOnly = await createRole(owner, { name: "Creatives only", permissions: ["companies.view", "creatives.view"] });
    const u = await addMember(db, owner, "u@example.test", "viewer");
    // Replace the org-wide role with the directory-only role, then grant per-company roles.
    await (await import("@/server/modules/members/service")).updateMember(owner, u.userId, { roleIds: [base.id] });
    await assignCompany(owner, { userId: u.userId, companyId: a.id, roleIds: [await getSystemRoleId(db, owner.organizationId, "analyst")] });
    await assignCompany(owner, { userId: u.userId, companyId: b.id, roleIds: [await getSystemRoleId(db, owner.organizationId, "viewer")] });
    const uc = ctxOf({ id: u.userId, organizationId: u.organizationId, email: u.email, name: u.name });
    expect((await listCampaigns(uc)).map((c) => c.metaCampaignId).sort()).toEqual(["ca", "cb"]);
    const csv = await exportCampaignsCsv(uc, {});
    expect(csv).toContain("Campaign ca");
    expect(csv).not.toContain("Campaign cb"); // no data.export in Company B

    const w = await addMember(db, owner, "w@example.test", "viewer");
    await (await import("@/server/modules/members/service")).updateMember(owner, w.userId, { roleIds: [base.id] });
    await assignCompany(owner, { userId: w.userId, companyId: b.id, roleIds: [creativesOnly.id] });
    const wc = ctxOf({ id: w.userId, organizationId: w.organizationId, email: w.email, name: w.name });
    await expect(listCampaigns(wc)).rejects.toMatchObject({ code: "forbidden" });
    const overview = await getOverview(wc);
    expect(overview.metrics.totalCampaigns).toMatchObject({ available: false, reason: "Requires campaign or analytics access" });
    expect(overview.recentActivity).toEqual([]); // no audit.view
  });

  it("changing a company's Meta ids requires meta.connect; DTOs don't expose storage keys", async () => {
    const a = await createCompany(owner, { name: "Company A" });
    expect("logoKey" in a).toBe(false);
    const custom = await createRole(owner, { name: "Company editor", permissions: ["companies.view", "companies.manage"] });
    const m = await addMember(db, owner, "m@example.test", "viewer");
    await assignCompany(owner, { userId: m.userId, companyId: a.id, roleIds: [custom.id] });
    const mc = ctxOf({ id: m.userId, organizationId: m.organizationId, email: m.email, name: m.name });
    await updateCompany(mc, a.id, { description: "fine" });
    await expect(updateCompany(mc, a.id, { metaAdAccountId: "act_1234567890" })).rejects.toMatchObject({ code: "forbidden" });
    expect((await updateCompany(owner, a.id, { metaAdAccountId: "act_1234567890" })).metaAdAccountId).toMatch(/1234567890/);
  });

  it("password-reset requests for deactivated users send nothing", async () => {
    const v = await addMember(db, owner, "gone@example.test", "viewer");
    const sent: string[] = [];
    setEmailSender(async (msg) => void sent.push(msg.to));
    await db.update(users).set({ status: "deactivated" }).where(and(eq(users.id, v.userId)));
    await requestPasswordReset({ email: v.email }, {});
    while (await runWorkerOnce("t", 5)) {
      /* nothing to deliver */
    }
    expect(sent).toEqual([]);
  });
});
