import { NextResponse } from "next/server";
import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { regenerateImages } from "@/server/modules/creatives/variations";

type P = { id: string };
/** Queues new images: { imagePrompt? } → 202. */
export const POST = apiRoute<P>(async (req, { ctx, params }) => {
  const body = req.headers.get("content-length") === "0" ? {} : await readJson(req).catch(() => ({}));
  return NextResponse.json(await regenerateImages(ctx, uuidParam.parse(params.id), body), { status: 202 });
});
