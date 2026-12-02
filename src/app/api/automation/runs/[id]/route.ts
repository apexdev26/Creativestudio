import { apiRoute, uuidParam } from "@/server/http/route";
import { getRun } from "@/server/modules/automation/service";

type P = { id: string };
export const GET = apiRoute<P>(async (_req, { ctx, params }) => getRun(ctx, uuidParam.parse(params.id)));