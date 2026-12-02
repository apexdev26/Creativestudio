import { z } from "zod";
import { apiRoute, uuidParam } from "@/server/http/route";
import { syncAdAccount } from "@/server/modules/meta/sync";

type P = { id: string };

/** Pull campaigns, ad sets, ads and daily insights (body: { days?: 1-90 }). */
export const POST = apiRoute<P>(async (req, { ctx, params }) => {
  const body = await req.json().catch(() => ({}));
  const { days } = z.object({ days: z.number().int().min(1).max(90).optional() }).parse(body ?? {});
  return syncAdAccount(ctx, uuidParam.parse(params.id), { days });
});