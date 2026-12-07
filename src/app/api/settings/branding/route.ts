import { apiRoute, readJson } from "@/server/http/route";
import { getBranding, updateBranding } from "@/server/modules/branding/service";

/** Current branding (any signed-in user — it's shown in the app anyway). */
export const GET = apiRoute(async (_req, { ctx }) => getBranding(ctx.organizationId));

/** { appName, companyName, copyrightText } — `settings.manage` (Super Administrator by default). */
export const PUT = apiRoute(async (req, { ctx }) => updateBranding(ctx, await readJson(req)));