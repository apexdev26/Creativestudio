import { apiRoute } from "@/server/http/route";
import { approvalSummary } from "@/server/modules/approvals/service";

export const GET = apiRoute(async (_req, { ctx }) => approvalSummary(ctx));