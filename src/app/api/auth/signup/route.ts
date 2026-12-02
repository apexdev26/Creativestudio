import { NextResponse } from "next/server";
import { publicRoute, parseJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { requestSignup, signupSchema } from "@/server/modules/auth/service";

/** Self sign-up: creates a pending account that an administrator must approve. Never signs the caller in. */
export const POST = publicRoute(
  async (req, { ip }) => {
    const body = await parseJson(req, signupSchema);
    await requestSignup(body, { ip, userAgent: req.headers.get("user-agent") });
    return NextResponse.json({ ok: true }, { status: 202 });
  },
  { rateLimit: RATE_LIMITS.signup },
);
