import { apiRoute } from "@/server/http/route";
import { badRequest } from "@/server/http/errors";
import { removeBrandingLogo, uploadBrandingLogo } from "@/server/modules/branding/service";

const MAX = 2 * 1024 * 1024;

/** multipart/form-data `file` (PNG/JPEG/WebP ≤ 2 MB) — `settings.manage`. */
export const POST = apiRoute(async (req, { ctx }) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX + 64 * 1024) throw badRequest("File exceeds 2 MB limit");
  const form = await req.formData().catch(() => {
    throw badRequest("Expected multipart/form-data");
  });
  const file = form.get("file");
  return uploadBrandingLogo(ctx, file instanceof File ? file : null);
});

/** Back to the default logo — `settings.manage`. */
export const DELETE = apiRoute(async (_req, { ctx }) => removeBrandingLogo(ctx));