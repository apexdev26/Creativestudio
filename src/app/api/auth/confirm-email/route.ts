import { publicRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { confirmEmailChange } from "@/server/modules/auth/account";

/** { token } from the link sent to the new address → { email }. POST only, so link scanners can't consume it. */
export const POST = publicRoute(async (req, { ip }) => confirmEmailChange(await readJson(req), { ip, userAgent: req.headers.get("user-agent") }), { rateLimit: RATE_LIMITS.passwordReset });