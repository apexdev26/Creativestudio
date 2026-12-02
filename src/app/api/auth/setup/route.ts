import { NextResponse } from "next/server";
import { publicRoute, parseJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { setupOrganization, setupSchema } from "@/server/modules/auth/service";
import { SESSION_COOKIE, sessionCookieOptions } from "@/server/auth/session";

export const POST = publicRoute(
  async (req, { ip }) => {
    const body = await parseJson(req, setupSchema);
    const { user, session } = await setupOrganization(body, { ip, userAgent: req.headers.get("user-agent") });
    const res = NextResponse.json({ user: { id: user.id, email: user.email, name: user.name }, mfa: session.mfaState }, { status: 201 });
    res.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return res;
  },
  { rateLimit: RATE_LIMITS.setup },
);