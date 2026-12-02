import { apiRoute, uuidParam } from "@/server/http/route";
import { retryCreativeRequest } from "@/server/modules/creatives/requests";

type P = { id: string };
export const POST = apiRoute<P>(async (_req, { ctx, params }) => retryCreativeRequest(ctx, uuidParam.parse(params.id)));
