import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { deleteTrackingTemplate, saveTrackingTemplate } from "@/server/modules/publishing/service";

type P = { id: string };
export const PUT = apiRoute<P>(async (req, { ctx, params }) => saveTrackingTemplate(ctx, await readJson(req), uuidParam.parse(params.id)));
export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => deleteTrackingTemplate(ctx, uuidParam.parse(params.id)));