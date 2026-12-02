import { NextResponse } from "next/server";
import { apiRoute, parseQuery, readJson } from "@/server/http/route";
import { createCreativeRequest, listCreativeRequests, requestListQuery } from "@/server/modules/creatives/requests";

export const GET = apiRoute(async (req, { ctx }) => listCreativeRequests(ctx, parseQuery(req, requestListQuery)));

/** Creates a bulk creative request and queues one copy job per company → 202 { id, plan }. */
export const POST = apiRoute(async (req, { ctx }) => NextResponse.json(await createCreativeRequest(ctx, await readJson(req)), { status: 202 }));
