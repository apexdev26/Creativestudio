import { apiRoute, readJson } from "@/server/http/route";
import { submitCompanyBatch } from "@/server/modules/approvals/service";

/** { requestId, companyId, approverId } → submits every completed draft creative of that company in the request. */
export const POST = apiRoute(async (req, { ctx }) => submitCompanyBatch(ctx, await readJson(req)));
