import { z } from "zod";
import { apiRoute, parseJson, uuidParam } from "@/server/http/route";
import { deleteComment, setCommentResolved } from "@/server/modules/approvals/service";

type P = { id: string; commentId: string };
/** { resolved: boolean } */
export const PATCH = apiRoute<P>(async (req, { ctx, params }) => {
  const { resolved } = await parseJson(req, z.object({ resolved: z.boolean() }));
  return setCommentResolved(ctx, uuidParam.parse(params.id), uuidParam.parse(params.commentId), resolved);
});
export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => deleteComment(ctx, uuidParam.parse(params.id), uuidParam.parse(params.commentId)));