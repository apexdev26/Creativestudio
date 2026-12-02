import { z } from "zod";
import { apiRoute, parseJson } from "@/server/http/route";
import { markRead } from "@/server/modules/notifications/service";

/** Body: { ids?: uuid[] } — omit ids to mark all as read. */
export const POST = apiRoute(async (req, { ctx }) => {
  const { ids } = await parseJson(req, z.object({ ids: z.array(z.uuid()).max(200).optional() }));
  return markRead(ctx, ids);
});
