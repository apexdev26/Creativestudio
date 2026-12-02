import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { submitForApproval } from "@/server/modules/approvals/service";

type P = { id: string };
/** { approverIds[], message?, dueAt? } — `creatives.assign`. Submits (or resubmits) for approval. */
export const POST = apiRoute<P>(async (req, { ctx, params }) => submitForApproval(ctx, uuidParam.parse(params.id), await readJson(req)));