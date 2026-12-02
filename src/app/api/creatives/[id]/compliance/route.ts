import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { manualComplianceReview, runCompliance } from "@/server/modules/creatives/variations";

type P = { id: string };
/** Runs the advisory AI compliance check on the current version (calls the analysis provider). */
export const POST = apiRoute<P>(async (_req, { ctx, params }) => runCompliance(ctx, uuidParam.parse(params.id)));
/** Manual review: { status: pass|needs_review|high_risk, note }. */
export const PUT = apiRoute<P>(async (req, { ctx, params }) => manualComplianceReview(ctx, uuidParam.parse(params.id), await readJson(req)));
