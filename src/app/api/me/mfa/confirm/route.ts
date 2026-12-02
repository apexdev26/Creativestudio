import { NextResponse } from "next/server";
import { apiRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { confirmMfaEnrollment } from "@/server/modules/auth/mfa";
import { createSession, logout } from "@/server/modules/auth/service";
import { SESSION_COOKIE, sessionCookieOptions } from "@/server/auth/session";

/** { code } → { recoveryCodes } (shown once). A forced-enrolment session is replaced by a verified one. */
export const POST = apiRoute(
  async (req, { ctx, ip }) => {
    const result = await confirmMfaEnrollment(ctx, await readJson(req));
    const res = NextResponse.json(result);
    const session = await createSession(ctx.userId, { ip, userAgent: req.headers.get("user-agent") }, { mfaState: "verified" });
    await logout(req.cookies.get(SESSION_COOKIE)?.value);
    res.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return res;
  },
  { rateLimit: RATE_LIMITS.mfa, allowMfaStates: ["enroll_required"] },
);