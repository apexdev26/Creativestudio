import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { isFullSession, validateSessionToken } from "@/server/modules/auth/service";
import { env } from "@/server/config/env";
import type { AuthContext } from "./context";

const isProd = process.env.NODE_ENV === "production";
/** `__Host-` prefix forces Secure, Path=/ and no Domain — prevents subdomain cookie injection. */
export const SESSION_COOKIE = isProd ? "__Host-apex_session" : "apex_session";

export function sessionCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax" as const,
    path: "/",
    expires,
  };
}

/**
 * Client IP for rate limiting and audit. X-Forwarded-For is client-controlled except for the entries
 * appended by our own proxies, so we take the entry TRUSTED_PROXY_HOPS from the right (default 1: one
 * load balancer / platform edge in front of the app). With 0 hops, forwarded headers are ignored.
 */
export function clientIp(h: Headers): string | null {
  const hops = env().TRUSTED_PROXY_HOPS;
  if (hops <= 0) return null;
  const fwd = h.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd.split(",").map((p) => p.trim()).filter(Boolean);
    const pick = parts[Math.max(0, parts.length - hops)];
    if (pick && /^[0-9a-fA-F:.]{2,64}$/.test(pick)) return pick;
    return null;
  }
  const real = h.get("x-real-ip")?.trim();
  return real && /^[0-9a-fA-F:.]{2,64}$/.test(real) ? real : null;
}

/** Any valid session, including ones still waiting for MFA (for the sign-in completion pages only). */
export const getAnySession = cache(async (): Promise<AuthContext | null> => {
  const store = await cookies();
  const ctx = await validateSessionToken(store.get(SESSION_COOKIE)?.value);
  if (!ctx) return null;
  const h = await headers();
  ctx.ip = clientIp(h);
  ctx.userAgent = h.get("user-agent");
  return ctx;
});

/** Current fully signed-in user for Server Components (deduplicated per request). */
export const getCurrentContext = cache(async (): Promise<AuthContext | null> => {
  const ctx = await getAnySession();
  return isFullSession(ctx) ? ctx : null;
});

export async function requireContext(): Promise<AuthContext> {
  const any = await getAnySession();
  if (any?.mfaState === "pending") redirect("/login/mfa");
  if (any?.mfaState === "enroll_required") redirect("/mfa-setup");
  if (!isFullSession(any)) redirect("/login");
  return any;
}
