import "server-only";
import { and, desc, eq, gt, lt } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { metaAdAccounts, metaConnections, metaOauthStates } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorize } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { env } from "@/server/config/env";
import { deleteSecret, getSecret, putSecret } from "@/server/security/vault";
import { generateToken, hashToken } from "@/server/security/tokens";
import { AppError, badRequest, notFound } from "@/server/http/errors";
import { MetaApiError, MetaClient } from "./client";

/** Permissions requested via Facebook Login. All require Advanced Access (App Review) for non-owned assets. */
export const META_SCOPES = [
  "ads_management",
  "ads_read",
  "business_management",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_ads",
  "instagram_basic",
] as const;

const STATE_TTL_MS = 10 * 60_000;
const LONG_LIVED_FALLBACK_DAYS = 60;

export function metaConfig() {
  const e = env();
  const redirectUri = e.META_OAUTH_REDIRECT_URI || `${new URL(e.APP_URL).origin}/api/meta/oauth/callback`;
  const missing: string[] = [];
  if (!e.META_APP_ID) missing.push("META_APP_ID");
  if (!e.META_APP_SECRET) missing.push("META_APP_SECRET");
  return {
    oauthConfigured: missing.length === 0,
    missing,
    appId: e.META_APP_ID ?? null,
    apiVersion: e.META_GRAPH_API_VERSION,
    redirectUri,
    scopes: [...META_SCOPES],
    loginConfigId: e.META_LOGIN_CONFIG_ID || null,
  };
}

function requireOAuthConfig() {
  const c = metaConfig();
  if (!c.oauthConfigured) {
    throw new AppError("integration_not_configured", `Meta app is not configured. Set ${c.missing.join(", ")} in the server environment.`);
  }
  return { ...c, appId: env().META_APP_ID!, appSecret: env().META_APP_SECRET! };
}

/** Raw (unauthenticated-token) Graph call for the OAuth endpoints that use client credentials. */
async function graphAppGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const client = new MetaClient("", { appSecret: null });
  // The OAuth endpoints authenticate with client_id/client_secret params, not a user token.
  return client.get<T>(path, params);
}

/** Map a Meta error to an AppError, marking the connection expired on token errors. */
export async function toAppError(err: unknown, connectionId?: string): Promise<never> {
  if (err instanceof MetaApiError) {
    const details = { metaCode: err.code, metaSubcode: err.subcode, userTitle: err.userTitle, userMessage: err.userMessage, fbtraceId: err.fbtraceId };
    if (err.isTokenError) {
      if (connectionId) {
        const db = await getDb();
        await db.update(metaConnections).set({ status: "expired", lastError: err.message }).where(eq(metaConnections.id, connectionId));
      }
      throw new AppError("reauthorization_required", "The Meta connection has expired or was revoked. Reauthorize it in Meta Integrations.", details);
    }
    if (err.isRateLimit) throw new AppError("rate_limited", "Meta API rate limit reached. Try again in a few minutes.", details);
    if (err.isPermissionError) {
      throw new AppError("upstream_error", `Meta denied this request (missing permission or app review): ${err.userMessage ?? err.message}`, details);
    }
    throw new AppError("upstream_error", `Meta API error: ${err.userMessage ?? err.message}`, details);
  }
  throw err;
}

// ── OAuth (Facebook Login) ───────────────────────────────────────────────────

export async function startOAuth(ctx: AuthContext) {
  await authorize(ctx, "meta.connect");
  const cfg = requireOAuthConfig();
  const db = await getDb();
  await db.delete(metaOauthStates).where(lt(metaOauthStates.expiresAt, new Date()));
  const state = generateToken();
  await db.insert(metaOauthStates).values({
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    stateHash: hashToken(state),
    expiresAt: new Date(Date.now() + STATE_TTL_MS),
  });
  const url = new URL(`https://www.facebook.com/${cfg.apiVersion}/dialog/oauth`);
  url.searchParams.set("client_id", cfg.appId);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  if (cfg.loginConfigId) url.searchParams.set("config_id", cfg.loginConfigId);
  else url.searchParams.set("scope", cfg.scopes.join(","));
  return { url: url.toString() };
}

export const oauthCallbackSchema = z.object({
  code: z.string().min(1).max(2000).optional(),
  state: z.string().min(20).max(200),
  error: z.string().max(200).optional(),
  error_description: z.string().max(1000).optional(),
});

export async function handleOAuthCallback(ctx: AuthContext, raw: unknown) {
  await authorize(ctx, "meta.connect");
  const q = oauthCallbackSchema.parse(raw);
  const db = await getDb();
  // Single-use state, bound to this user and organization (CSRF / login-fixation protection).
  const [state] = await db
    .delete(metaOauthStates)
    .where(
      and(
        eq(metaOauthStates.stateHash, hashToken(q.state)),
        eq(metaOauthStates.userId, ctx.userId),
        eq(metaOauthStates.organizationId, ctx.organizationId),
        gt(metaOauthStates.expiresAt, new Date()),
      ),
    )
    .returning();
  if (!state) throw badRequest("The Meta authorization request is invalid or expired. Please start again.");
  if (q.error || !q.code) throw badRequest(`Meta authorization was not completed: ${q.error_description ?? q.error ?? "no code returned"}`);

  const cfg = requireOAuthConfig();
  try {
    const short = await graphAppGet<{ access_token: string }>("oauth/access_token", {
      client_id: cfg.appId,
      client_secret: cfg.appSecret,
      redirect_uri: cfg.redirectUri,
      code: q.code,
    });
    const long = await graphAppGet<{ access_token: string; expires_in?: number }>("oauth/access_token", {
      grant_type: "fb_exchange_token",
      client_id: cfg.appId,
      client_secret: cfg.appSecret,
      fb_exchange_token: short.access_token,
    });
    const expiresAt = new Date(Date.now() + (long.expires_in ?? LONG_LIVED_FALLBACK_DAYS * 86400) * 1000);
    return await storeConnection(ctx, { token: long.access_token, type: "user", expiresAt });
  } catch (e) {
    return toAppError(e);
  }
}

// ── System user token ────────────────────────────────────────────────────────

export const systemTokenSchema = z.object({ accessToken: z.string().trim().min(20).max(1000) });

/**
 * Agencies typically use a Business Manager System User token (non-expiring, scoped to assigned assets).
 * The token is validated against Meta before being stored encrypted; it's never echoed back.
 */
export async function connectSystemUserToken(ctx: AuthContext, raw: unknown) {
  await authorize(ctx, "meta.connect");
  const { accessToken } = systemTokenSchema.parse(raw);
  let expiresAt: Date | null = null;
  const cfg = metaConfig();
  if (cfg.oauthConfigured) {
    try {
      const dbg = await graphAppGet<{ data?: { is_valid?: boolean; expires_at?: number } }>("debug_token", {
        input_token: accessToken,
        access_token: `${env().META_APP_ID}|${env().META_APP_SECRET}`,
      });
      if (dbg.data?.is_valid === false) throw badRequest("Meta reports this token is not valid.");
      if (dbg.data?.expires_at) expiresAt = new Date(dbg.data.expires_at * 1000);
    } catch (e) {
      if (e instanceof AppError) throw e;
      return toAppError(e);
    }
  }
  return storeConnection(ctx, { token: accessToken, type: "system_user", expiresAt });
}

async function storeConnection(ctx: AuthContext, input: { token: string; type: "user" | "system_user"; expiresAt: Date | null }) {
  const client = new MetaClient(input.token);
  let me: { id: string; name?: string };
  let perms: { data: { permission: string; status: string }[] };
  try {
    me = await client.get("me", { fields: "id,name" });
    perms = await client.get("me/permissions");
  } catch (e) {
    return toAppError(e);
  }
  const granted = perms.data.filter((p) => p.status === "granted").map((p) => p.permission);
  const declined = perms.data.filter((p) => p.status !== "granted").map((p) => p.permission);
  const db = await getDb();
  const values = {
    organizationId: ctx.organizationId,
    connectedBy: ctx.userId,
    connectionType: input.type,
    metaUserId: me.id,
    metaUserName: me.name ?? null,
    tokenLast4: input.token.slice(-4),
    tokenExpiresAt: input.expiresAt,
    scopes: granted,
    declinedScopes: declined,
    status: "active" as const,
    lastError: null,
  };
  const conn = await db.transaction(async (tx) => {
    const [c] = await tx
      .insert(metaConnections)
      .values(values)
      .onConflictDoUpdate({ target: [metaConnections.organizationId, metaConnections.metaUserId], set: values })
      .returning();
    await putSecret({ organizationId: ctx.organizationId, ownerType: "meta_connection", ownerId: c!.id }, input.token, tx);
    return c;
  });
  await recordAudit(ctx, {
    action: "meta.connect",
    entityType: "meta_connection",
    entityId: conn!.id,
    newValue: { type: input.type, metaUser: me.name ?? me.id, scopes: granted, declined, expiresAt: input.expiresAt },
  });
  return toConnectionDTO(conn!);
}

// ── Reading / using connections ──────────────────────────────────────────────

export type MetaConnection = typeof metaConnections.$inferSelect;

/** Safe view: no token material other than last 4 chars. */
export function toConnectionDTO(c: MetaConnection) {
  const missingScopes = META_SCOPES.filter((s) => !c.scopes.includes(s));
  const expiringSoon = !!c.tokenExpiresAt && c.tokenExpiresAt.getTime() - Date.now() < 7 * 86400_000;
  return {
    id: c.id,
    connectionType: c.connectionType,
    metaUserId: c.metaUserId,
    metaUserName: c.metaUserName,
    tokenHint: c.tokenLast4 ? `••••${c.tokenLast4}` : null,
    tokenExpiresAt: c.tokenExpiresAt,
    expiringSoon: c.status === "active" && expiringSoon,
    scopes: c.scopes,
    declinedScopes: c.declinedScopes,
    missingScopes,
    status: c.tokenExpiresAt && c.tokenExpiresAt < new Date() && c.status === "active" ? ("expired" as const) : c.status,
    lastError: c.lastError,
    lastSyncedAt: c.lastSyncedAt,
    createdAt: c.createdAt,
  };
}
export type ConnectionDTO = ReturnType<typeof toConnectionDTO>;

export async function listConnections(ctx: AuthContext) {
  await authorize(ctx, "meta.view");
  const db = await getDb();
  const rows = await db.select().from(metaConnections).where(eq(metaConnections.organizationId, ctx.organizationId)).orderBy(desc(metaConnections.createdAt));
  return rows.map(toConnectionDTO);
}

export async function loadConnection(organizationId: string, connectionId: string) {
  const db = await getDb();
  const [c] = await db.select().from(metaConnections).where(and(eq(metaConnections.id, connectionId), eq(metaConnections.organizationId, organizationId)));
  if (!c) throw notFound("Meta connection");
  return c;
}

/** Build an API client for a connection; refuses revoked/expired connections. The token is read from the RLS vault. */
export async function clientFor(c: MetaConnection) {
  if (c.status === "revoked") throw new AppError("reauthorization_required", "This Meta connection was disconnected.");
  if (c.status === "expired" || (c.tokenExpiresAt && c.tokenExpiresAt < new Date())) {
    throw new AppError("reauthorization_required", "The Meta connection has expired. Reauthorize it in Meta Integrations.");
  }
  const token = await getSecret({ organizationId: c.organizationId, ownerType: "meta_connection", ownerId: c.id });
  if (!token) throw new AppError("reauthorization_required", "The Meta connection has no stored token. Reconnect it in Meta Integrations.");
  return new MetaClient(token);
}

/** Client for the connection that owns an ad account (by local id). */
export async function clientForAdAccount(organizationId: string, adAccountId: string) {
  const db = await getDb();
  const [row] = await db
    .select({ account: metaAdAccounts, connection: metaConnections })
    .from(metaAdAccounts)
    .innerJoin(metaConnections, eq(metaConnections.id, metaAdAccounts.connectionId))
    .where(and(eq(metaAdAccounts.id, adAccountId), eq(metaAdAccounts.organizationId, organizationId)));
  if (!row) throw notFound("Ad account");
  return { account: row.account, connection: row.connection, client: await clientFor(row.connection) };
}

/**
 * Disconnect: revokes the app's permissions for OAuth users (best effort), destroys the stored token
 * and marks the connection revoked. Synced history (campaigns, insights) is retained for reporting/audit.
 */
export async function disconnect(ctx: AuthContext, connectionId: string) {
  await authorize(ctx, "meta.connect");
  const c = await loadConnection(ctx.organizationId, connectionId);
  let revokeNote: string | null = null;
  if (c.connectionType === "user" && c.status === "active") {
    try {
      await (await clientFor(c)).delete("me/permissions");
    } catch (e) {
      revokeNote = e instanceof Error ? e.message : "revoke failed";
    }
  }
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.update(metaConnections).set({ status: "revoked", tokenLast4: null, lastError: revokeNote }).where(eq(metaConnections.id, connectionId));
    // Destroy the token itself (synced history stays for reporting/audit).
    await deleteSecret({ organizationId: ctx.organizationId, ownerType: "meta_connection", ownerId: connectionId }, tx);
  });
  await recordAudit(ctx, { action: "meta.disconnect", entityType: "meta_connection", entityId: connectionId, newValue: { revokeNote } });
}
