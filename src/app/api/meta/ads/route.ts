import { NextResponse } from "next/server";
import { z } from "zod";
import { apiRoute, parseQuery, readJson } from "@/server/http/route";
import { badRequest } from "@/server/http/errors";
import { createAd } from "@/server/modules/meta/operations";
import { listAds } from "@/server/modules/meta/queries";

export const GET = apiRoute(async (req, { ctx }) => {
  const q = parseQuery(req, z.object({ adAccountId: z.uuid(), adSetId: z.uuid().optional() }));
  return listAds(ctx, q.adAccountId, q.adSetId);
});

/**
 * Publish an ad to Meta in PAUSED state (creative + ad). Accepts JSON (with imageUrl) or
 * multipart/form-data with fields `data` (JSON) and `image` (PNG/JPEG/WebP up to 30 MB).
 */
export const POST = apiRoute(async (req, { ctx }) => {
  const type = req.headers.get("content-type") ?? "";
  if (type.startsWith("multipart/form-data")) {
    if (Number(req.headers.get("content-length") ?? 0) > 31 * 1024 * 1024) throw badRequest("Upload exceeds 30 MB");
    const form = await req.formData();
    let data: unknown;
    try {
      data = JSON.parse(String(form.get("data") ?? "{}"));
    } catch {
      throw badRequest("Malformed data field");
    }
    const image = form.get("image");
    return NextResponse.json(await createAd(ctx, data, image instanceof File && image.size > 0 ? image : null), { status: 201 });
  }
  return NextResponse.json(await createAd(ctx, await readJson(req)), { status: 201 });
});