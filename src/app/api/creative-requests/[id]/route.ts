import { apiRoute, uuidParam } from "@/server/http/route";
import { getCreativeRequest } from "@/server/modules/creatives/requests";

type P = { id: string };
export const GET = apiRoute<P>(async (_req, { ctx, params }) => getCreativeRequest(ctx, uuidParam.parse(params.id)));
