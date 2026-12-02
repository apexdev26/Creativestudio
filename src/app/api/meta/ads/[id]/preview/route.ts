import { z } from "zod";
import { apiRoute, parseQuery, uuidParam } from "@/server/http/route";
import { getAdPreview } from "@/server/modules/meta/operations";

type P = { id: string };

export const GET = apiRoute<P>(async (req, { ctx, params }) => {
  const { format } = parseQuery(req, z.object({ format: z.string().max(40).default("MOBILE_FEED_STANDARD") }));
  return getAdPreview(ctx, uuidParam.parse(params.id), format);
});