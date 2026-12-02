import { apiRoute, uuidParam } from "@/server/http/route";
import { listApprovers } from "@/server/modules/creatives/variations";

type P = { id: string };
/** Active users who can approve creatives for this company (flagged company approvers first). */
export const GET = apiRoute<P>(async (_req, { ctx, params }) => listApprovers(ctx, uuidParam.parse(params.id)));
