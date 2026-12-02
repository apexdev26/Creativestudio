import { apiRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { regenerateRecoveryCodes } from "@/server/modules/auth/mfa";

/** { code } (current TOTP) → new set of recovery codes; old ones stop working. */
export const POST = apiRoute(async (req, { ctx }) => regenerateRecoveryCodes(ctx, await readJson(req)), { rateLimit: RATE_LIMITS.mfa });