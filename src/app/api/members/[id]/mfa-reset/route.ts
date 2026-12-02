import { apiRoute, uuidParam } from "@/server/http/route";
import { resetMemberMfa } from "@/server/modules/auth/mfa";

/** Clear a member's two-step verification (lost device) and sign them out everywhere. members.manage. */
export const POST = apiRoute<{ id: string }>(async (_req, { ctx, params }) => {
  await resetMemberMfa(ctx, uuidParam.parse(params.id));
  return { ok: true };
});