import { apiRoute } from "@/server/http/route";
import { analyticsBreakdown } from "@/server/modules/analytics/service";

/** Alias of /analytics/breakdown?by=campaign (requirements §19). Same filters. */
export const GET = apiRoute(async (req, { ctx }) => analyticsBreakdown(ctx, { ...Object.fromEntries(req.nextUrl.searchParams), by: "campaign" }));