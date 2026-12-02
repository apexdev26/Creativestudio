import { apiRoute } from "@/server/http/route";
import { providerKeySchema, removeProvider } from "@/server/modules/ai/config";

type P = { key: string };

export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => {
  await removeProvider(ctx, providerKeySchema.parse(params.key));
});