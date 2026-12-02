import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { deleteDraft, getDraft, updateDraft } from "@/server/modules/publishing/service";

type P = { id: string };
export const GET = apiRoute<P>(async (_req, { ctx, params }) => getDraft(ctx, uuidParam.parse(params.id)));
export const PATCH = apiRoute<P>(async (req, { ctx, params }) => updateDraft(ctx, uuidParam.parse(params.id), await readJson(req)));
export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => deleteDraft(ctx, uuidParam.parse(params.id)));