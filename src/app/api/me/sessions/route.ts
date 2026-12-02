import { apiRoute } from "@/server/http/route";
import { listMySessions } from "@/server/modules/auth/account";

export const GET = apiRoute(async (_req, { ctx }) => ({ sessions: await listMySessions(ctx) }));