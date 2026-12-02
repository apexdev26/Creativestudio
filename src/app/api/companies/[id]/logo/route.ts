import { apiRoute, uuidParam } from "@/server/http/route";
import { getCompanyLogo, LOGO_MAX_BYTES, removeCompanyLogo, uploadCompanyLogo } from "@/server/modules/companies/service";
import { badRequest, notFound } from "@/server/http/errors";
import { mimeFromKey } from "@/server/modules/storage";

type P = { id: string };

/** Streams the logo only to users who can view the company. */
export const GET = apiRoute<P>(async (_req, { ctx, params }) => {
  const logo = await getCompanyLogo(ctx, uuidParam.parse(params.id));
  if (!logo) throw notFound("Logo");
  return new Response(new Uint8Array(logo.data), {
    headers: {
      "Content-Type": mimeFromKey(logo.key),
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  });
});

export const POST = apiRoute<P>(async (req, { ctx, params }) => {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > LOGO_MAX_BYTES + 64 * 1024) throw badRequest("File exceeds 2 MB limit");
  const form = await req.formData().catch(() => {
    throw badRequest("Expected multipart/form-data");
  });
  const file = form.get("file");
  return uploadCompanyLogo(ctx, uuidParam.parse(params.id), file instanceof File ? file : null);
});

export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => removeCompanyLogo(ctx, uuidParam.parse(params.id)));
