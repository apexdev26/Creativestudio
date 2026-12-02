import { apiRoute, readJson } from "@/server/http/route";
import { askAnalytics } from "@/server/modules/analytics/assistant";

/** { question, days?, companyId? } → AI answer grounded in the caller's synced data (advisory only). Provider budget/rpm caps apply. */
export const POST = apiRoute(async (req, { ctx }) => askAnalytics(ctx, await readJson(req)));
