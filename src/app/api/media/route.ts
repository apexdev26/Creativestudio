import { NextResponse } from "next/server";
import { apiRoute, parseQuery } from "@/server/http/route";
import { badRequest } from "@/server/http/errors";
import { listMedia, mediaListQuery, MEDIA_VIDEO_MAX_BYTES, uploadMedia } from "@/server/modules/media/service";

export const GET = apiRoute(async (req, { ctx }) => listMedia(ctx, parseQuery(req, mediaListQuery)));

/** multipart/form-data: `file` + `data` JSON { companyId, title?, tags?, campaignId? } → 201. */
export const POST = apiRoute(async (req, { ctx }) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MEDIA_VIDEO_MAX_BYTES + 256 * 1024) throw badRequest("File exceeds the 100 MB limit");
  const form = await req.formData().catch(() => {
    throw badRequest("Expected multipart/form-data");
  });
  let meta: unknown;
  try {
    meta = JSON.parse(String(form.get("data") ?? "{}"));
  } catch {
    throw badRequest("`data` must be JSON");
  }
  const file = form.get("file");
  return NextResponse.json(await uploadMedia(ctx, meta, file instanceof File ? file : null), { status: 201 });
});
