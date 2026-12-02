import { apiRoute, parseQuery } from "@/server/http/route";
import { approvalListQuery, listApprovals } from "@/server/modules/approvals/service";

/** ?tab=mine|pending|approved|rejected|revision_requested|draft&companyId=&q=&page=&pageSize= */
export const GET = apiRoute(async (req, { ctx }) => listApprovals(ctx, parseQuery(req, approvalListQuery)));