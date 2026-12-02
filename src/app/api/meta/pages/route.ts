import { z } from "zod";
import { apiRoute, parseQuery } from "@/server/http/route";
import { authorizeAnywhere } from "@/server/modules/rbac/access";
import { listPagesAndInstagram } from "@/server/modules/meta/assets";

export const GET = apiRoute(async (req, { ctx }) => {
  await authorizeAnywhere(ctx, "meta.view");
  return listPagesAndInstagram(ctx, parseQuery(req, z.object({ companyId: z.uuid().optional() })));
});