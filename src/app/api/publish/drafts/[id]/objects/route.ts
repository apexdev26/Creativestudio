import { apiRoute, uuidParam } from "@/server/http/route";
import { publishedObjects } from "@/server/modules/publishing/service";

type P = { id: string };
export const GET = apiRoute<P>(async (_req, { ctx, params }) => publishedObjects(ctx, uuidParam.parse(params.id)));