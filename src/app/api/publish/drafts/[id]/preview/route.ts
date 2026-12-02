import { apiRoute, uuidParam } from "@/server/http/route";
import { badRequest } from "@/server/http/errors";
import { previewDraft } from "@/server/modules/publishing/service";

type P = { id: string };
/** ?format=MOBILE_FEED_STANDARD… → Meta preview iframe src. Uploads images to the ad account; creates no ad. */
export const GET = apiRoute<P>(async (req, { ctx, params }) => {
  const format = req.nextUrl.searchParams.get("format");
  if (!format) throw badRequest("format is required");
  return previewDraft(ctx, uuidParam.parse(params.id), format);
});