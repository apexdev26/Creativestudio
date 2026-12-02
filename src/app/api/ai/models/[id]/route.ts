import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { updateModel } from "@/server/modules/ai/config";

type P = { id: string };

/** Update pricing (USD per 1M tokens / per image) or enable/disable a model. */
export const PATCH = apiRoute<P>(async (req, { ctx, params }) => updateModel(ctx, uuidParam.parse(params.id), await readJson(req)));