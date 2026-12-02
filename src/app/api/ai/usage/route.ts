import { apiRoute } from "@/server/http/route";
import { authorize } from "@/server/modules/rbac/access";
import { monthlySpend, usageSummary } from "@/server/modules/ai/runtime";

/** Current-month usage by provider/model with estimated cost (requires integrations.manage). */
export const GET = apiRoute(async (_req, { ctx }) => {
  await authorize(ctx, "integrations.manage");
  const [rows, total] = await Promise.all([usageSummary(ctx.organizationId), monthlySpend(ctx.organizationId)]);
  return { rows, totalCostUsd: total };
});