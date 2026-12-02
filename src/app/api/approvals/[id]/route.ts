import { apiRoute, uuidParam } from "@/server/http/route";
import { getApprovalState } from "@/server/modules/approvals/service";
import { getCreative } from "@/server/modules/creatives/variations";

type P = { id: string };
/** Review payload: the creative (versions, assets, compliance) + assignments, history and comments. */
export const GET = apiRoute<P>(async (_req, { ctx, params }) => {
  const id = uuidParam.parse(params.id);
  const [creative, approval] = await Promise.all([getCreative(ctx, id), getApprovalState(ctx, id)]);
  return { creative, approval };
});