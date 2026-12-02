import { z } from "zod";
import { apiRoute, uuidParam } from "@/server/http/route";
import { getRunArtifact } from "@/server/modules/automation/service";
import { contentDisposition } from "@/server/modules/storage";

type P = { id: string; n: string };
/** Report files: need analytics.view + data.export across the run's whole scope. */
export const GET = apiRoute<P>(async (_req, { ctx, params }) => {
  const f = await getRunArtifact(ctx, uuidParam.parse(params.id), z.coerce.number().int().min(0).max(20).parse(params.n));
  return new Response(new Uint8Array(f.data), {
    headers: { "Content-Type": f.mimeType, "Content-Disposition": contentDisposition("attachment", f.filename), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
});