import { apiRoute } from "@/server/http/route";
import { providerKeySchema, testProvider } from "@/server/modules/ai/config";

type P = { key: string };

/** Verifies the key by listing models; stores discovered models. */
export const POST = apiRoute<P>(async (_req, { ctx, params }) => testProvider(ctx, providerKeySchema.parse(params.key)));