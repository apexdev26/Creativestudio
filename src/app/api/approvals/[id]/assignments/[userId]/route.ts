import { apiRoute, uuidParam } from "@/server/http/route";
import { removeAssignment } from "@/server/modules/approvals/service";

type P = { id: string; userId: string };
export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => removeAssignment(ctx, uuidParam.parse(params.id), uuidParam.parse(params.userId)));