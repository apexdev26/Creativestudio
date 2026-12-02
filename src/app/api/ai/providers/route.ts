import { apiRoute, readJson } from "@/server/http/route";
import { listProviders, upsertProvider } from "@/server/modules/ai/config";

export const GET = apiRoute(async (_req, { ctx }) => listProviders(ctx));

/** Add or update a provider: { providerKey, apiKey?, isEnabled?, isDefault?, defaultModels?, limits? }. Keys are never returned. */
export const POST = apiRoute(async (req, { ctx }) => upsertProvider(ctx, await readJson(req)));