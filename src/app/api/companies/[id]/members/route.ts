import { apiRoute, uuidParam } from "@/server/http/route";
import { listCompanyMembers } from "@/server/modules/companies/service";

type P = { id: string };

export const GET = apiRoute<P>(async (_req, { ctx, params }) => listCompanyMembers(ctx, uuidParam.parse(params.id)));
