import { apiRoute, uuidParam } from "@/server/http/route";
import { revokeMySession } from "@/server/modules/auth/account";

export const DELETE = apiRoute<{ id: string }>(async (_req, { ctx, params }) => {
  await revokeMySession(ctx, uuidParam.parse(params.id));
});