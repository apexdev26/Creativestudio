import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { deleteCreative, getCreative, updateCreative } from "@/server/modules/creatives/variations";

type P = { id: string };
export const GET = apiRoute<P>(async (_req, { ctx, params }) => getCreative(ctx, uuidParam.parse(params.id)));
/** Edits copy → new version (resets an approved creative to pending). */
export const PATCH = apiRoute<P>(async (req, { ctx, params }) => updateCreative(ctx, uuidParam.parse(params.id), await readJson(req)));
export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => deleteCreative(ctx, uuidParam.parse(params.id)));
