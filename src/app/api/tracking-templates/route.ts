import { NextResponse } from "next/server";
import { apiRoute, readJson } from "@/server/http/route";
import { listTrackingTemplates, saveTrackingTemplate } from "@/server/modules/publishing/service";

/** ?companyId= → org-wide + that company's templates. */
export const GET = apiRoute(async (req, { ctx }) => listTrackingTemplates(ctx, req.nextUrl.searchParams.get("companyId") || undefined));
/** { name, companyId|null, params:[{key,value}], isDefault } */
export const POST = apiRoute(async (req, { ctx }) => NextResponse.json(await saveTrackingTemplate(ctx, await readJson(req)), { status: 201 }));