import { apiRoute, readJson } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { sendTestEmail } from "@/server/modules/email/settings";

/** Send a test email to the signed-in administrator with the submitted SMTP settings — `settings.manage`. */
export const POST = apiRoute(async (req, { ctx }) => sendTestEmail(ctx, await readJson(req)), { rateLimit: RATE_LIMITS.emailTest });

/** SMTP handshakes can be slow. */
export const maxDuration = 60;
