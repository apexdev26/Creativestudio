import { apiRoute } from "@/server/http/route";
import { exportCampaignsCsv } from "@/server/modules/meta/queries";

const BOM = String.fromCharCode(0xfeff); // lets Excel detect UTF-8

export const GET = apiRoute(async (req, { ctx }) => {
  const csv = await exportCampaignsCsv(ctx, Object.fromEntries(req.nextUrl.searchParams.entries()));
  const name = `campaigns-${new Date().toISOString().slice(0, 10)}.csv`;
  return new Response(BOM + csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
});
