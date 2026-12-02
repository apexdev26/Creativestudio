import { apiRoute, uuidParam } from "@/server/http/route";
import { retryJob } from "@/server/modules/ai/jobs";

type P = { id: string };

export const POST = apiRoute<P>(async (_req, { ctx, params }) => retryJob(ctx, uuidParam.parse(params.id)));