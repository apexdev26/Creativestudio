import { NextResponse } from "next/server";
import { apiRoute, parseQuery } from "@/server/http/route";
import { createCompany, listCompanies } from "@/server/modules/companies/service";
import { companyListQuerySchema } from "@/lib/validation/company";
import { badRequest } from "@/server/http/errors";

export const GET = apiRoute(async (req, { ctx }) => listCompanies(ctx, parseQuery(req, companyListQuerySchema)));

export const POST = apiRoute(async (req, { ctx }) => {
  const body = await req.json().catch(() => {
    throw badRequest("Malformed JSON body");
  });
  return NextResponse.json(await createCompany(ctx, body), { status: 201 });
});
