import { apiRoute, uuidParam } from "@/server/http/route";
import { cancelJob } from "@/server/modules/ai/jobs";

type P = { id: string };

export const POST = apiRoute<P>(async (_req, { ctx, params }) => cancelJob(ctx, uuidParam.parse(params.id)));