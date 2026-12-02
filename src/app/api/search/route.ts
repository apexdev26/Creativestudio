import { z } from "zod";
import { apiRoute, parseQuery } from "@/server/http/route";
import { globalSearch } from "@/server/modules/search/service";

export const GET = apiRoute(async (req, { ctx }) => {
  const { q } = parseQuery(req, z.object({ q: z.string().max(100).default("") }));
  return globalSearch(ctx, q);
});
