import { apiRoute } from "@/server/http/route";
import { analyticsOverview } from "@/server/modules/analytics/service";

/** Alias of /analytics/overview (consolidated reporting across the caller's companies). */
export const GET = apiRoute(async (req, { ctx }) => analyticsOverview(ctx, Object.fromEntries(req.nextUrl.searchParams)));