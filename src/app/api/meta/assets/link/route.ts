import { apiRoute, readJson } from "@/server/http/route";
import { linkAsset } from "@/server/modules/meta/assets";

/** { assetType: "ad_account"|"page"|"instagram", assetId, companyId|null } */
export const POST = apiRoute(async (req, { ctx }) => linkAsset(ctx, await readJson(req)));