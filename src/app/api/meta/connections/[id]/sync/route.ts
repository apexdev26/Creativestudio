import { apiRoute, uuidParam } from "@/server/http/route";
import { discoverAssets } from "@/server/modules/meta/assets";

type P = { id: string };

/** Re-discover businesses, ad accounts, pages and Instagram accounts for a connection. */
export const POST = apiRoute<P>(async (_req, { ctx, params }) => discoverAssets(ctx, uuidParam.parse(params.id)));