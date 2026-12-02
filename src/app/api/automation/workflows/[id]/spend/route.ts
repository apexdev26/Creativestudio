import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { setSpendChanges } from "@/server/modules/automation/service";

type P = { id: string };
/** { enabled, acknowledge: true } — enabling needs campaigns.edit + campaigns.publish + budgets.manage in scope. */
export const POST = apiRoute<P>(async (req, { ctx, params }) => setSpendChanges(ctx, uuidParam.parse(params.id), await readJson(req)));