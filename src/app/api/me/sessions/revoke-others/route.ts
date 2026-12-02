import { apiRoute } from "@/server/http/route";
import { revokeOtherSessions } from "@/server/modules/auth/account";

export const POST = apiRoute(async (_req, { ctx }) => revokeOtherSessions(ctx));