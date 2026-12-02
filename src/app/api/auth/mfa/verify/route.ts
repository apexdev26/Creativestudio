import { NextResponse } from "next/server";
import { apiRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { verifyLoginMfa } from "@/server/modules/auth/mfa";
import { SESSION_COOKIE, sessionCookieOptions } from "@/server/auth/session";

/** Second sign-in step: { code } (6-digit TOTP or a recovery code). Replaces the pending session cookie. */
export const POST = apiRoute(
  async (req, { ctx, ip }) => {
    const { session, method } = await verifyLoginMfa(ctx, await readJson(req), { ip, userAgent: req.headers.get("user-agent") });
    const res = NextResponse.json({ ok: true, method });
    res.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return res;
  },
  { rateLimit: RATE_LIMITS.mfa, allowMfaStates: ["pending"] },
);