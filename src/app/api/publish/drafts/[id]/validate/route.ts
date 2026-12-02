import { apiRoute, uuidParam } from "@/server/http/route";
import { validateDraft } from "@/server/modules/publishing/service";

type P = { id: string };
/** Runs every pre-publish check → { ok, issues[{level: error|warning|info, field, message}] }. Calls nothing on Meta. */
export const POST = apiRoute<P>(async (_req, { ctx, params }) => validateDraft(ctx, uuidParam.parse(params.id)));