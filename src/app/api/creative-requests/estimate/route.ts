import { apiRoute, readJson } from "@/server/http/route";
import { estimateCreativeRequest } from "@/server/modules/creatives/requests";

/** Validates a request and returns the planned provider calls + image cost estimate. Nothing is generated. */
export const POST = apiRoute(async (req, { ctx }) => estimateCreativeRequest(ctx, await readJson(req)));
