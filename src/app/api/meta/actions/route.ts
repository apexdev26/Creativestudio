import { apiRoute, readJson } from "@/server/http/route";
import { runMetaAction } from "@/server/modules/meta/operations";

/**
 * Edit existing Meta objects: set_status | update_budget | rename | duplicate.
 * Activating delivery or changing budgets first returns { status: "confirmation_required", confirmationToken, summary };
 * resend the identical body with confirmationToken after the user explicitly confirms.
 */
export const POST = apiRoute(async (req, { ctx }) => runMetaAction(ctx, await readJson(req)));