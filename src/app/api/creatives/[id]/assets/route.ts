import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { attachMedia, removeAsset } from "@/server/modules/creatives/variations";

type P = { id: string };
/** { mediaId, role?: primary|card_n, sizeKey? } → new version with that image slot replaced. */
export const POST = apiRoute<P>(async (req, { ctx, params }) => attachMedia(ctx, uuidParam.parse(params.id), await readJson(req)));
/** { role, sizeKey } → new version without that slot. */
export const DELETE = apiRoute<P>(async (req, { ctx, params }) => removeAsset(ctx, uuidParam.parse(params.id), await readJson(req)));
