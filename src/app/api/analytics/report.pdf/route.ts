import { eq } from "drizzle-orm";
import { apiRoute } from "@/server/http/route";
import { getDb } from "@/server/db/client";
import { companies, organizations } from "@/server/db/schema";
import { analyticsPdf } from "@/server/modules/analytics/pdf";
import { contentDisposition } from "@/server/modules/storage";

/** PDF performance report for the current filters (`data.export`). */
export const GET = apiRoute(async (req, { ctx }) => {
  const params = Object.fromEntries(req.nextUrl.searchParams);
  const db = await getDb();
  const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ctx.organizationId));
  const [company] = params.companyId ? await db.select({ name: companies.name, org: companies.organizationId }).from(companies).where(eq(companies.id, params.companyId)) : [];
  const { bytes, filename } = await analyticsPdf(ctx, params, { organizationName: org?.name ?? "", scopeLabel: company && company.org === ctx.organizationId ? company.name : "All companies you can access" });
  return new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": contentDisposition("attachment", filename), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
});