import { z } from "zod";
import { apiRoute, uuidParam } from "@/server/http/route";
import { getJobImage } from "@/server/modules/ai/jobs";

type P = { id: string; n: string };

export const GET = apiRoute<P>(async (_req, { ctx, params }) => {
  const img = await getJobImage(ctx, uuidParam.parse(params.id), z.coerce.number().int().min(0).max(20).parse(params.n));
  return new Response(new Uint8Array(img.data), {
    headers: { "Content-Type": img.mediaType, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" },
  });
});