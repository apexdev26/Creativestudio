import { apiRoute, uuidParam } from "@/server/http/route";
import { deletePrompt } from "@/server/modules/creatives/requests";

type P = { id: string };
export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => deletePrompt(ctx, uuidParam.parse(params.id)));
