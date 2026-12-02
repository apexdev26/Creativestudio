import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { decide } from "@/server/modules/approvals/service";

type P = { id: string };
/** { versionNo, feedback? } — `creatives.approve`. 409 if the creative changed or was already decided. */
export const POST = apiRoute<P>(async (req, { ctx, params }) => decide(ctx, uuidParam.parse(params.id), { ...((await readJson(req)) as object), decision: "approved" }));