import { apiRoute, readJson } from "@/server/http/route";
import { unassignCompany } from "@/server/modules/members/service";

export const POST = apiRoute(async (req, { ctx }) => {
  await unassignCompany(ctx, await readJson(req));
  return { ok: true };
});
