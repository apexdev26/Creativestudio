import { apiRoute, parseQuery } from "@/server/http/route";
import { listRuns, runListQuery } from "@/server/modules/automation/service";

export const GET = apiRoute(async (req, { ctx }) => listRuns(ctx, parseQuery(req, runListQuery)));