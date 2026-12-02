import { z } from "zod";
import { apiRoute, parseQuery } from "@/server/http/route";
import { listNotifications, unreadCount } from "@/server/modules/notifications/service";

const query = z.object({
  unread: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export const GET = apiRoute(async (req, { ctx }) => {
  const q = parseQuery(req, query);
  const [items, unread] = await Promise.all([
    listNotifications(ctx, { unreadOnly: q.unread === "true", limit: q.limit }),
    unreadCount(ctx),
  ]);
  return { items, unread };
});
