import { NextResponse } from "next/server";
import { apiRoute, readJson } from "@/server/http/route";
import { createRole, listRoles } from "@/server/modules/rbac/roles";

export const GET = apiRoute(async (_req, { ctx }) => listRoles(ctx));

export const POST = apiRoute(async (req, { ctx }) =>
  NextResponse.json(await createRole(ctx, await readJson(req)), { status: 201 }),
);
