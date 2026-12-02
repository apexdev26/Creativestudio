import { apiRoute, parseQuery } from "@/server/http/route";
import { listRecommendations, recListQuery } from "@/server/modules/automation/service";

/** ?status=open|applied|dismissed|expired|failed&companyId= (campaigns.view scope) */
export const GET = apiRoute(async (req, { ctx }) => listRecommendations(ctx, parseQuery(req, recListQuery)));