import { apiRoute } from "@/server/http/route";
import { analyticsOverview } from "@/server/modules/analytics/service";

/** KPI totals per currency, previous-period totals, daily series. Filters: days|from,to, companyId, adAccountId, campaignId, adSetId, adId, objective, status, platform, placement. */
export const GET = apiRoute(async (req, { ctx }) => analyticsOverview(ctx, Object.fromEntries(req.nextUrl.searchParams)));