import { apiRoute } from "@/server/http/route";
import { listStudioCompanies } from "@/server/modules/creatives/requests";

/** Company selection grid: companies where the user may generate, with brand and Meta status. */
export const GET = apiRoute(async (_req, { ctx }) => listStudioCompanies(ctx));
