import { NextResponse } from "next/server";
import { publicRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { requestPasswordReset } from "@/server/modules/auth/account";

/** { email } → always 202 with the same body (no account enumeration). */
export const POST = publicRoute(
  async (req, { ip }) => {
    const { emailEnabled } = await requestPasswordReset(await readJson(req), { ip, userAgent: req.headers.get("user-agent") });
    return NextResponse.json({ ok: true, emailEnabled }, { status: 202 });
  },
  { rateLimit: RATE_LIMITS.passwordReset },
);