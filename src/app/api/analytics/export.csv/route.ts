import { apiRoute } from "@/server/http/route";
import { analyticsCsv } from "@/server/modules/analytics/service";
import { contentDisposition } from "@/server/modules/storage";

/** CSV of a breakdown (`data.export`). Formula-injection safe. */
export const GET = apiRoute(async (req, { ctx }) => {
  const { csv, filename } = await analyticsCsv(ctx, Object.fromEntries(req.nextUrl.searchParams));
  return new Response(String.fromCharCode(0xfeff) + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": contentDisposition("attachment", filename), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
});