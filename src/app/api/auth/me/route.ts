import { apiRoute } from "@/server/http/route";
import { getMe } from "@/server/modules/members/service";

export const GET = apiRoute(async (_req, { ctx }) => ({ ...(await getMe(ctx)), mfaState: ctx.mfaState ?? "none" }), { allowMfaStates: ["enroll_required"] });
