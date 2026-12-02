import { apiRoute, readJson } from "@/server/http/route";
import { assignCompany } from "@/server/modules/members/service";

export const POST = apiRoute(async (req, { ctx }) => assignCompany(ctx, await readJson(req)));
