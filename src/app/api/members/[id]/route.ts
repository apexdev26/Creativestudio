import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { getMember, updateMember } from "@/server/modules/members/service";

type P = { id: string };

export const GET = apiRoute<P>(async (_req, { ctx, params }) => getMember(ctx, uuidParam.parse(params.id)));

export const PATCH = apiRoute<P>(async (req, { ctx, params }) =>
  updateMember(ctx, uuidParam.parse(params.id), await readJson(req)),
);
