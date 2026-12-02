import { apiRoute } from "@/server/http/route";
import { RATE_LIMITS } from "@/server/http/rate-limit";
import { startMfaEnrollment } from "@/server/modules/auth/mfa";

/** Start enrolment → { secret, otpauthUrl, qrDataUrl }. The seed stays pending until confirmed. */
export const POST = apiRoute(async (_req, { ctx }) => startMfaEnrollment(ctx), { rateLimit: RATE_LIMITS.mfa, allowMfaStates: ["enroll_required"] });