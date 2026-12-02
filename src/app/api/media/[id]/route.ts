import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { deleteMedia, getMedia, updateMedia } from "@/server/modules/media/service";

type P = { id: string };
export const GET = apiRoute<P>(async (_req, { ctx, params }) => getMedia(ctx, uuidParam.parse(params.id)));
/** { filename?, title?, notes?, tags?, campaignId? } */
export const PATCH = apiRoute<P>(async (req, { ctx, params }) => updateMedia(ctx, uuidParam.parse(params.id), await readJson(req)));
/** Soft delete; 409 while a creative uses the file. */
export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => deleteMedia(ctx, uuidParam.parse(params.id)));
