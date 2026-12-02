import { apiRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { changePassword } from "@/server/modules/auth/account";

/** { currentPassword, newPassword } — signs out your other sessions. */
export const POST = apiRoute(async (req, { ctx }) => {
  await changePassword(ctx, await readJson(req));
  return { ok: true };
}, { rateLimit: RATE_LIMITS.login });