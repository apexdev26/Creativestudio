import { z } from "zod";
import { apiRoute, parseJson, uuidParam } from "@/server/http/route";
import { deleteCompany, getCompany, setCompanyStatus, updateCompany } from "@/server/modules/companies/service";
import { badRequest } from "@/server/http/errors";

type P = { id: string };

export const GET = apiRoute<P>(async (_req, { ctx, params }) => getCompany(ctx, uuidParam.parse(params.id)));

/** PATCH accepts profile fields and/or { status: "active" | "inactive" }. */
export const PATCH = apiRoute<P>(async (req, { ctx, params }) => {
  const id = uuidParam.parse(params.id);
  const body = (await req.json().catch(() => {
    throw badRequest("Malformed JSON body");
  })) as Record<string, unknown>;
  const { status, ...profile } = body ?? {};
  let result = Object.keys(profile).length ? await updateCompany(ctx, id, profile) : await getCompany(ctx, id);
  if (status !== undefined) result = await setCompanyStatus(ctx, id, z.enum(["active", "inactive"]).parse(status));
  return result;
});

/** Soft delete. Body: { confirmName } must equal the company name. */
export const DELETE = apiRoute<P>(async (req, { ctx, params }) => {
  const { confirmName } = await parseJson(req, z.object({ confirmName: z.string().max(200) }));
  await deleteCompany(ctx, uuidParam.parse(params.id), confirmName);
});
