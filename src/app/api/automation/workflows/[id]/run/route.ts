import { NextResponse } from "next/server";
import { apiRoute, readJson, uuidParam } from "@/server/http/route";
import { runWorkflowNow } from "@/server/modules/automation/service";

type P = { id: string };
/** { companyId?, creativeId? } → 202 queued run. */
export const POST = apiRoute<P>(async (req, { ctx, params }) => {
  const body = req.headers.get("content-length") === "0" ? {} : await readJson(req).catch(() => ({}));
  return NextResponse.json(await runWorkflowNow(ctx, uuidParam.parse(params.id), body), { status: 202 });
});