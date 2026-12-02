import { apiRoute, parseQuery } from "@/server/http/route";
import { creativeListQuery, listCreatives } from "@/server/modules/creatives/variations";

export const GET = apiRoute(async (req, { ctx }) => listCreatives(ctx, parseQuery(req, creativeListQuery)));
