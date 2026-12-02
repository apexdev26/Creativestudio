import { z } from "zod";
import { apiRoute, parseJson } from "@/server/http/route";
import { getNotificationPrefs, setNotificationPrefs } from "@/server/modules/notifications/service";

export const GET = apiRoute(async (_req, { ctx }) => getNotificationPrefs(ctx));
export const PATCH = apiRoute(async (req, { ctx }) => setNotificationPrefs(ctx, await parseJson(req, z.object({ emailNotifications: z.boolean() }))));