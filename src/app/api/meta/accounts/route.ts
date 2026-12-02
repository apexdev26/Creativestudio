import { z } from "zod";
import { apiRoute, parseQuery } from "@/server/http/route";
import { listAdAccounts } from "@/server/modules/meta/assets";

export const GET = apiRoute(async (req, { ctx }) => listAdAccounts(ctx, parseQuery(req, z.object({ companyId: z.uuid().optional() }))));