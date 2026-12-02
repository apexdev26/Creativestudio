import { apiRoute, uuidParam } from "@/server/http/route";
import { cancelCreativeRequest } from "@/server/modules/creatives/requests";

type P = { id: string };
export const POST = apiRoute<P>(async (_req, { ctx, params }) => cancelCreativeRequest(ctx, uuidParam.parse(params.id)));
