import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { deleteRole, updateRole } from "@/server/modules/rbac/roles";

type P = { id: string };

export const PATCH = apiRoute<P>(async (req, { ctx, params }) => updateRole(ctx, uuidParam.parse(params.id), await readJson(req)));

export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => {
  await deleteRole(ctx, uuidParam.parse(params.id));
});
