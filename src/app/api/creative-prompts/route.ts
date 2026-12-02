import { apiRoute, readJson } from "@/server/http/route";
import { createPrompt, listPrompts } from "@/server/modules/creatives/requests";

export const GET = apiRoute(async (_req, { ctx }) => listPrompts(ctx));
export const POST = apiRoute(async (req, { ctx }) => createPrompt(ctx, await readJson(req)));
