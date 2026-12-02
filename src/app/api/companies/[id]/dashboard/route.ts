import { apiRoute, uuidParam } from "@/server/http/route";
import { getCompanyDashboard } from "@/server/modules/dashboard/service";

type P = { id: string };

export const GET = apiRoute<P>(async (_req, { ctx, params }) => getCompanyDashboard(ctx, uuidParam.parse(params.id)));
