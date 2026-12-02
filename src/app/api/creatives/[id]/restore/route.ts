import { z } from "zod";
import { apiRoute, parseJson, uuidParam } from "@/server/http/route";
import { restoreVersion } from "@/server/modules/creatives/variations";

type P = { id: string };
export const POST = apiRoute<P>(async (req, { ctx, params }) => {
  const { versionNo } = await parseJson(req, z.object({ versionNo: z.coerce.number().int().min(1) }));
  return restoreVersion(ctx, uuidParam.parse(params.id), versionNo);
});
