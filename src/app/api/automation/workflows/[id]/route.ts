import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { deleteWorkflow, getWorkflow, updateWorkflow } from "@/server/modules/automation/service";

type P = { id: string };
export const GET = apiRoute<P>(async (_req, { ctx, params }) => getWorkflow(ctx, uuidParam.parse(params.id)));
/** Full replace. The editor becomes the owner; automatic spend changes switch off when behaviour or owner changes. */
export const PUT = apiRoute<P>(async (req, { ctx, params }) => updateWorkflow(ctx, uuidParam.parse(params.id), await readJson(req)));
export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => deleteWorkflow(ctx, uuidParam.parse(params.id)));