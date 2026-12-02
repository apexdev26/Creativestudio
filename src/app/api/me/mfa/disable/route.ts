import { apiRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { disableMfa } from "@/server/modules/auth/mfa";

/** { password, code } — not allowed when the user's role requires MFA. */
export const POST = apiRoute(async (req, { ctx }) => {
  await disableMfa(ctx, await readJson(req));
  return { ok: true };
}, { rateLimit: RATE_LIMITS.mfa });