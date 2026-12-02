import { NextResponse } from "next/server";
import { apiRoute, readJson } from "@/server/http/route";
import { createWorkflow, listWorkflows } from "@/server/modules/automation/service";

export const GET = apiRoute(async (_req, { ctx }) => listWorkflows(ctx));
/** { name, description?, companyId|null, templateKey?, trigger, actions[], isEnabled } */
export const POST = apiRoute(async (req, { ctx }) => NextResponse.json(await createWorkflow(ctx, await readJson(req)), { status: 201 }));