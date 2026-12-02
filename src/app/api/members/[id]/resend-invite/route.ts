import { apiRoute, uuidParam } from "@/server/http/route";
import { resendInvitation } from "@/server/modules/members/service";

type P = { id: string };

export const POST = apiRoute<P>(async (_req, { ctx, params }) => resendInvitation(ctx, uuidParam.parse(params.id)));
