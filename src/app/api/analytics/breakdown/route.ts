import { apiRoute } from "@/server/http/route";
import { analyticsBreakdown } from "@/server/modules/analytics/service";

/** ?by=day|week|month|company|account|campaign|adset|ad|creative|objective|platform|placement&sort=&dir=&limit= + filters. */
export const GET = apiRoute(async (req, { ctx }) => analyticsBreakdown(ctx, Object.fromEntries(req.nextUrl.searchParams)));