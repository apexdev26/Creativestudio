import { NextResponse } from "next/server";
import { publicRoute, parseJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { login, loginSchema } from "@/server/modules/auth/service";
import { SESSION_COOKIE, sessionCookieOptions } from "@/server/auth/session";

/** Password step. `mfa` tells the client what's next: none | pending (enter code) | enroll_required (set up MFA). */
export const POST = publicRoute(
  async (req, { ip }) => {
    const body = await parseJson(req, loginSchema);
    const { user, session } = await login(body, { ip, userAgent: req.headers.get("user-agent") });
    const res = NextResponse.json({ user: { id: user.id, email: user.email, name: user.name }, mfa: session.mfaState });
    res.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return res;
  },
  { rateLimit: RATE_LIMITS.login },
);