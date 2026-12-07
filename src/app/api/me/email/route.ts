import { apiRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { cancelEmailChange, requestEmailChange } from "@/server/modules/auth/account";

/**
 * { newEmail, currentPassword, code? } → { status: "verification_sent", pendingEmail } (email delivery on)
 * or { status: "changed", email } (no email delivery: applied after re-authentication).
 */
export const POST = apiRoute(async (req, { ctx }) => requestEmailChange(ctx, await readJson(req)), { rateLimit: RATE_LIMITS.login });

/** Cancel a pending, unconfirmed change. */
export const DELETE = apiRoute(async (_req, { ctx }) => {
  await cancelEmailChange(ctx);
});