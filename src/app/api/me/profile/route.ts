import { apiRoute, readJson } from "@/server/http/route";
import { getMyProfile, updateMyProfile } from "@/server/modules/auth/account";

/** { name, email, mfaEnabled, pendingEmail, pendingExpiresAt, emailDelivery } */
export const GET = apiRoute(async (_req, { ctx }) => getMyProfile(ctx));

/** { name } */
export const PATCH = apiRoute(async (req, { ctx }) => updateMyProfile(ctx, await readJson(req)));