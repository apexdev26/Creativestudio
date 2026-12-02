import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { publishDraft } from "@/server/modules/publishing/service";

type P = { id: string };
/**
 * Step 1 `{}` → validates and returns { status: "confirmation_required", confirmationToken, summary }.
 * Step 2 `{ confirmationToken }` → creates campaign/ad set (if new), creative and ad on Meta, all PAUSED.
 */
export const POST = apiRoute<P>(async (req, { ctx, params }) => {
  const body = req.headers.get("content-length") === "0" ? {} : await readJson(req).catch(() => ({}));
  return publishDraft(ctx, uuidParam.parse(params.id), body);
});