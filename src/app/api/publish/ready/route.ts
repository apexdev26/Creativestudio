import { apiRoute } from "@/server/http/route";
import { listReadyCreatives } from "@/server/modules/publishing/service";

/** Approved creatives (current version approved) the caller can turn into ads. ?companyId= */
export const GET = apiRoute(async (req, { ctx }) => listReadyCreatives(ctx, Object.fromEntries(req.nextUrl.searchParams)));