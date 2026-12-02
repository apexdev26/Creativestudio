import { z } from "zod";
import { apiRoute, parseQuery } from "@/server/http/route";
import { getOverview } from "@/server/modules/dashboard/service";

export const GET = apiRoute(async (req, { ctx }) =>
  getOverview(ctx, parseQuery(req, z.object({ companyId: z.uuid().optional() }))),
);
