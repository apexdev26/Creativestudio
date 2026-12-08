import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { errorResponse } from "@/server/http/route";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/cron/worker — scheduled housekeeping for serverless hosts (Vercel Cron sends
 * `Authorization: Bearer $CRON_SECRET`). Does what the resident worker loop does on a timer:
 * maintenance, recommendation expiry, scheduled Meta syncs and automations, then drains a few jobs.
 * Disabled (404) unless CRON_SECRET is set (at least 32 characters).
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 32) return NextResponse.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 });
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: { code: "unauthenticated", message: "Unauthorized" } }, { status: 401 });
  }
  try {
    const { runMaintenance, heartbeat } = await import("@/server/modules/ai/worker");
    const { runWorkerOnce } = await import("@/server/modules/ai/jobs");
    const { scheduleMetaSyncs } = await import("@/server/modules/meta/sync");
    const { expireRecommendations, scheduleAutomations } = await import("@/server/modules/automation/engine");
    const id = `cron-${Date.now()}`;
    await heartbeat(id).catch(() => undefined);
    await expireRecommendations().catch(() => undefined);
    await runMaintenance();
    const metaSyncs = await scheduleMetaSyncs().catch(() => 0);
    const automations = await scheduleAutomations().catch(() => 0);
    const processed = await runWorkerOnce(id, 3);
    return NextResponse.json({ ok: true, metaSyncs, automations, processed }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e, { route: "/api/cron/worker", method: "GET" });
  }
}
