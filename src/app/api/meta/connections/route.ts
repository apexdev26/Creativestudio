import { NextResponse } from "next/server";
import { apiRoute, readJson } from "@/server/http/route";
import { connectSystemUserToken, listConnections } from "@/server/modules/meta/connections";
import { discoverAssets } from "@/server/modules/meta/assets";

export const GET = apiRoute(async (_req, { ctx }) => listConnections(ctx));

/** Add a Business Manager System User token: { accessToken }. Validated with Meta, stored encrypted, never returned. */
export const POST = apiRoute(async (req, { ctx }) => {
  const conn = await connectSystemUserToken(ctx, await readJson(req));
  const discovered = await discoverAssets(ctx, conn.id).catch((e: Error) => ({ error: e.message }));
  return NextResponse.json({ connection: conn, discovered }, { status: 201 });
});