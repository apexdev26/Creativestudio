import { apiRoute, uuidParam } from "@/server/http/route";
import { disconnect } from "@/server/modules/meta/connections";

type P = { id: string };

/** Disconnect: revoke app permissions (OAuth users), destroy the token. Synced history is retained. */
export const DELETE = apiRoute<P>(async (_req, { ctx, params }) => {
  await disconnect(ctx, uuidParam.parse(params.id));
});