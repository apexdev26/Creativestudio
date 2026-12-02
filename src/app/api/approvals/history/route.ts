import { apiRoute, parseQuery } from "@/server/http/route";
import { approvalHistory, historyQuery } from "@/server/modules/approvals/service";

export const GET = apiRoute(async (req, { ctx }) => approvalHistory(ctx, parseQuery(req, historyQuery)));