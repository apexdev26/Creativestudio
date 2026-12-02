import { apiRoute } from "@/server/http/route";
import { getMfaStatus } from "@/server/modules/auth/mfa";

export const GET = apiRoute(async (_req, { ctx }) => getMfaStatus(ctx), { allowMfaStates: ["enroll_required"] });