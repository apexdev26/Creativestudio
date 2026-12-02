import { apiRoute, uuidParam } from "@/server/http/route";
import { dismissRecommendation } from "@/server/modules/automation/service";

type P = { id: string };
export const POST = apiRoute<P>(async (_req, { ctx, params }) => dismissRecommendation(ctx, uuidParam.parse(params.id)));