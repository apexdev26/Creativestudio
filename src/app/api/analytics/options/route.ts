import { apiRoute } from "@/server/http/route";
import { filterOptions } from "@/server/modules/analytics/service";

export const GET = apiRoute(async (_req, { ctx }) => filterOptions(ctx));