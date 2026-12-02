import { apiRoute, uuidParam } from "@/server/http/route";
import { getJob } from "@/server/modules/ai/jobs";

type P = { id: string };

export const GET = apiRoute<P>(async (_req, { ctx, params }) => getJob(ctx, uuidParam.parse(params.id)));