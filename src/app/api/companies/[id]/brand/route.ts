import { apiRoute, uuidParam } from "@/server/http/route";
import { getCompany, upsertBrand } from "@/server/modules/companies/service";
import { badRequest } from "@/server/http/errors";

type P = { id: string };

export const GET = apiRoute<P>(async (_req, { ctx, params }) => (await getCompany(ctx, uuidParam.parse(params.id))).brand);

export const PUT = apiRoute<P>(async (req, { ctx, params }) => {
  const body = await req.json().catch(() => {
    throw badRequest("Malformed JSON body");
  });
  return upsertBrand(ctx, uuidParam.parse(params.id), body);
});
