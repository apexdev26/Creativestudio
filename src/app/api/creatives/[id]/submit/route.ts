import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { submitForApproval } from "@/server/modules/approvals/service";

type P = { id: string };
/** Assigns an approver and marks the creative pending approval: { approverId, message? }. */
export const POST = apiRoute<P>(async (req, { ctx, params }) => submitForApproval(ctx, uuidParam.parse(params.id), await readJson(req)));
