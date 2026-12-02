import { publicRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { resetPassword } from "@/server/modules/auth/account";

/** { token, password } → sets the password, signs out every session. */
export const POST = publicRoute(
  async (req, { ip }) => {
    await resetPassword(await readJson(req), { ip, userAgent: req.headers.get("user-agent") });
    return { ok: true };
  },
  { rateLimit: RATE_LIMITS.passwordReset },
);