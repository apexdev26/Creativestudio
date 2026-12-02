import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { applyRecommendation } from "@/server/modules/automation/service";

type P = { id: string };
/** Pause → applied; budget change → { status: "confirmation_required", confirmationToken, summary } first, then resend with the token. */
export const POST = apiRoute<P>(async (req, { ctx, params }) => {
  const body = req.headers.get("content-length") === "0" ? {} : await readJson(req).catch(() => ({}));
  return applyRecommendation(ctx, uuidParam.parse(params.id), body);
});