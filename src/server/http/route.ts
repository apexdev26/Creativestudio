import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError, z } from "zod";
import { env } from "@/server/config/env";
import type { AuthContext } from "@/server/auth/context";
import { SESSION_COOKIE, clientIp } from "@/server/auth/session";
import { validateSessionToken } from "@/server/modules/auth/service";
import { AppError, unauthenticated, validationFailed } from "./errors";
import { RATE_LIMITS, enforceRateLimit, type RateLimitRule } from "./rate-limit";
import { newRequestId, reportError } from "@/server/observability";
import { kickServerlessWorker } from "@/server/modules/ai/serverless-worker";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for cookie-authenticated APIs: SameSite=Lax cookies + a strict Origin check on every
 * state-changing request. Browsers always send Origin on cross-site POST/PATCH/DELETE, so a missing
 * or foreign Origin is rejected.
 */
export function checkOrigin(req: Request) {
  if (SAFE_METHODS.has(req.method)) return;
  const origin = req.headers.get("origin");
  const allowed = new Set<string>([new URL(env().APP_URL).origin]);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (host) {
    const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
    allowed.add(`${proto}://${host}`);
  }
  if (!origin || !allowed.has(origin)) throw new AppError("csrf_failed", "Cross-site request blocked");
}

export interface RouteOptions {
  /** Require an authenticated session (default true). */
  auth?: boolean;
  /**
   * Accept sessions that haven't completed MFA: "pending" (password ok, code not yet entered) and/or
   * "enroll_required" (role requires MFA, not enrolled yet). Default: only fully signed-in sessions.
   */
  allowMfaStates?: ("pending" | "enroll_required")[];
  /** Extra rate-limit rule (applied by IP). Default limits per user are always applied. */
  rateLimit?: RateLimitRule;
}

export interface RouteContext<P> {
  ctx: AuthContext;
  params: P;
  ip: string | null;
}
export interface PublicRouteContext<P> {
  ctx: AuthContext | null;
  params: P;
  ip: string | null;
}

type Handler<P, C> = (req: NextRequest, rc: C) => Promise<Response | unknown>;

export function errorResponse(err: unknown, info: { requestId?: string; route?: string; method?: string; ctx?: AuthContext | null } = {}) {
  if (err instanceof ZodError) err = validationFailed(z.flattenError(err));
  if (err instanceof AppError) {
    const res = NextResponse.json(
      { error: { code: err.code, message: err.message, details: err.details ?? undefined } },
      { status: err.status },
    );
    const retry = (err.details as { retryAfterSec?: number } | undefined)?.retryAfterSec;
    if (retry) res.headers.set("Retry-After", String(retry));
    return res;
  }
  // Unknown errors: report server-side (scrubbed), return a generic message with a reference id.
  reportError(err, { source: "api", requestId: info.requestId, route: info.route, method: info.method, userId: info.ctx?.userId, organizationId: info.ctx?.organizationId });
  return NextResponse.json({ error: { code: "internal_error", message: "Something went wrong", requestId: info.requestId } }, { status: 500 });
}

function wrap<P, C>(opts: RouteOptions, handler: Handler<P, C>) {
  return async (req: NextRequest, segment: { params: Promise<P> }) => {
    const requestId = newRequestId(req.headers.get("x-request-id"));
    let authCtx: AuthContext | null = null;
    const res = await (async () => {
    try {
      checkOrigin(req);
      const ip = clientIp(req.headers);
      if (opts.rateLimit) await enforceRateLimit(opts.rateLimit, ip ?? "unknown");
      let ctx = await validateSessionToken(req.cookies.get(SESSION_COOKIE)?.value);
      if (ctx && (ctx.mfaState === "pending" || ctx.mfaState === "enroll_required") && !opts.allowMfaStates?.includes(ctx.mfaState)) {
        // Half-signed-in sessions only reach the endpoints that finish signing in.
        if (opts.auth === false) ctx = null;
        else if (ctx.mfaState === "pending") throw new AppError("mfa_required", "Enter the code from your authenticator app to finish signing in.");
        else throw new AppError("mfa_enrollment_required", "Your role requires two-step verification. Set it up to continue.");
      }
      if (opts.auth !== false && !ctx) throw unauthenticated();
      authCtx = ctx;
      if (ctx) {
        ctx.ip = ip;
        ctx.userAgent = req.headers.get("user-agent");
        await enforceRateLimit(SAFE_METHODS.has(req.method) ? RATE_LIMITS.apiRead : RATE_LIMITS.apiWrite, ctx.userId);
      }
      const params = segment?.params ? await segment.params : ({} as P);
      const result = await handler(req, { ctx, params, ip } as C);
      // Serverless hosts have no long-running worker: a successful write may have queued jobs, so drain
      // the queue in the background of this request (no-op in other worker modes).
      if (!SAFE_METHODS.has(req.method) && !(result instanceof Response && result.status >= 400)) kickServerlessWorker();
      if (result instanceof Response) return result;
      if (result === undefined) return new NextResponse(null, { status: 204 });
      return NextResponse.json(result);
    } catch (err) {
      return errorResponse(err, { requestId, route: req.nextUrl.pathname.replace(/[0-9a-f-]{36}/gi, ":id"), method: req.method, ctx: authCtx });
    }
    })();
    res.headers.set("X-Request-Id", requestId);
    return res;
  };
}

/** Authenticated API route. */
export function apiRoute<P = Record<string, never>>(
  handler: Handler<P, RouteContext<P>>,
  opts: Omit<RouteOptions, "auth"> = {},
) {
  return wrap<P, RouteContext<P>>({ ...opts, auth: true }, handler);
}

/** Public (unauthenticated) API route — still CSRF-checked and rate-limited. */
export function publicRoute<P = Record<string, never>>(
  handler: Handler<P, PublicRouteContext<P>>,
  opts: Omit<RouteOptions, "auth" | "allowMfaStates"> = {},
) {
  return wrap<P, PublicRouteContext<P>>({ ...opts, auth: false }, handler);
}

/** Parse a JSON body with a zod schema (422 on failure, 400 on malformed JSON, 413-ish on huge bodies). */
export async function parseJson<T extends z.ZodType>(req: Request, schema: T): Promise<z.output<T>> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 1_000_000) throw new AppError("bad_request", "Request body too large");
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new AppError("bad_request", "Malformed JSON body");
  }
  return schema.parse(body);
}

/** Read a JSON body without a schema (service layer validates). */
export async function readJson(req: Request): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 1_000_000) throw new AppError("bad_request", "Request body too large");
  try {
    return await req.json();
  } catch {
    throw new AppError("bad_request", "Malformed JSON body");
  }
}

export function parseQuery<T extends z.ZodType>(req: NextRequest, schema: T): z.output<T> {
  return schema.parse(Object.fromEntries(req.nextUrl.searchParams.entries()));
}

export const uuidParam = z.uuid();
