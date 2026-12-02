import { apiRoute, readJson } from "@/server/http/route";
import { enhancePrompt } from "@/server/modules/ai/tasks";

/** { companyId, prompt, objective?, platform?, format?, dimensions?, providerKey?, model?, quality? } — returns a suggestion for review. */
export const POST = apiRoute(async (req, { ctx }) => enhancePrompt(ctx, await readJson(req)));