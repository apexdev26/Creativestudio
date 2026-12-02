import { apiRoute } from "@/server/http/route";
import { authorizeAnywhere } from "@/server/modules/rbac/access";
import { metaConfig } from "@/server/modules/meta/connections";

/** Non-secret integration configuration status (which env vars are missing, API version, redirect URI). */
export const GET = apiRoute(async (_req, { ctx }) => {
  await authorizeAnywhere(ctx, "meta.view");
  return metaConfig();
});