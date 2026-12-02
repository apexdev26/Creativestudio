import { apiRoute, uuidParam } from "@/server/http/route";
import { badRequest } from "@/server/http/errors";
import { MEDIA_IMAGE_MAX_BYTES } from "@/server/modules/media/service";
import { uploadReplacement } from "@/server/modules/approvals/service";

type P = { id: string };
/** multipart: `file` + `data` JSON { role, sizeKey, fit?: true, note? } → new version with that image slot replaced. */
export const POST = apiRoute<P>(async (req, { ctx, params }) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MEDIA_IMAGE_MAX_BYTES + 256 * 1024) throw badRequest("Images are limited to 15 MB");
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
  return uploadReplacement(ctx, uuidParam.parse(params.id), meta, file instanceof File ? file : null);
});