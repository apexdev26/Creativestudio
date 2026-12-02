import { NextResponse } from "next/server";
import { z } from "zod";
import { apiRoute, parseQuery, readJson } from "@/server/http/route";
import { createAdSet } from "@/server/modules/meta/operations";
import { listAdSets } from "@/server/modules/meta/queries";

export const GET = apiRoute(async (req, { ctx }) => {
  const q = parseQuery(req, z.object({ adAccountId: z.uuid(), campaignId: z.uuid().optional() }));
  return listAdSets(ctx, q.adAccountId, q.campaignId);
});

/** Creates the ad set on Meta in PAUSED state. */
export const POST = apiRoute(async (req, { ctx }) => NextResponse.json(await createAdSet(ctx, await readJson(req)), { status: 201 }));