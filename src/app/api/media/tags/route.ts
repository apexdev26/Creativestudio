import { apiRoute } from "@/server/http/route";
import { listMediaTags } from "@/server/modules/media/service";

export const GET = apiRoute(async (_req, { ctx }) => listMediaTags(ctx));
