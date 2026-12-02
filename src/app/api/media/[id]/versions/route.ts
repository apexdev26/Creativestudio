import { NextResponse } from "next/server";
import { apiRoute, uuidParam } from "@/server/http/route";
import { badRequest } from "@/server/http/errors";
import { MEDIA_VIDEO_MAX_BYTES, uploadMediaVersion } from "@/server/modules/media/service";

type P = { id: string };
/** multipart/form-data `file` → new version of the item (201). */
export const POST = apiRoute<P>(async (req, { ctx, params }) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MEDIA_VIDEO_MAX_BYTES + 256 * 1024) throw badRequest("File exceeds the 100 MB limit");
  const form = await req.formData().catch(() => {
    throw badRequest("Expected multipart/form-data");
  });
  const file = form.get("file");
  return NextResponse.json(await uploadMediaVersion(ctx, uuidParam.parse(params.id), file instanceof File ? file : null), { status: 201 });
});
