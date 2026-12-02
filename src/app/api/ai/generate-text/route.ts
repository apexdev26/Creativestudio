import { apiRoute, readJson } from "@/server/http/route";
import { generateAdCopy } from "@/server/modules/ai/tasks";

/** Ad copy variations: { companyId, brief, objective?, variations (1-10), destinationUrl?, providerKey?, model?, quality? }. */
export const POST = apiRoute(async (req, { ctx }) => generateAdCopy(ctx, await readJson(req)));