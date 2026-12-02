import { apiRoute, readJson } from "@/server/http/route";
import { badRequest } from "@/server/http/errors";
import { analyzeCreative } from "@/server/modules/ai/tasks";

/**
 * Advisory compliance check. JSON { companyId, headline, primaryText, description, cta, destinationUrl, … }
 * or multipart with `data` (JSON) + optional `image` (PNG/JPEG/WebP, up to 5 MB).
 */
export const POST = apiRoute(async (req, { ctx }) => {
  if ((req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    if (Number(req.headers.get("content-length") ?? 0) > 6 * 1024 * 1024) throw badRequest("Upload exceeds 5 MB");
    const form = await req.formData();
    let data: unknown;
    try {
      data = JSON.parse(String(form.get("data") ?? "{}"));
    } catch {
      throw badRequest("Malformed data field");
    }
    const image = form.get("image");
    return analyzeCreative(ctx, data, image instanceof File && image.size > 0 ? image : null);
  }
  return analyzeCreative(ctx, await readJson(req));
});