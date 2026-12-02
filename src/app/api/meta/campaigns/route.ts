import { NextResponse } from "next/server";
import { apiRoute, readJson } from "@/server/http/route";
import { createCampaign } from "@/server/modules/meta/operations";
import { listCampaigns } from "@/server/modules/meta/queries";

export const GET = apiRoute(async (req, { ctx }) => listCampaigns(ctx, Object.fromEntries(req.nextUrl.searchParams.entries())));

/** Creates the campaign on Meta in PAUSED state. */
export const POST = apiRoute(async (req, { ctx }) => NextResponse.json(await createCampaign(ctx, await readJson(req)), { status: 201 }));