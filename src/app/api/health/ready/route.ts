import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb, rlsStatus } from "@/server/db/client";
import { systemHeartbeats } from "@/server/db/schema";
import { resolveWorkerMode } from "@/server/modules/ai/worker-mode";

export const dynamic = "force-dynamic";

const WORKER_STALE_MS = 2 * 60_000;

/**
 * Readiness probe for load balancers / uptime monitors. 503 when the database is unreachable.
 * Reports (without configuration details) whether RLS is enforced and whether a worker is alive;
 * those are "degraded" rather than failing so a missing worker doesn't take the web tier offline.
 */
export async function GET() {
  const checks: Record<string, "ok" | "degraded" | "unavailable"> = {};
  try {
    const db = await getDb();
    await db.execute(sql`select 1`);
    checks.database = "ok";
    checks.rls = (await rlsStatus(db)).enforced ? "ok" : "degraded";
    const mode = resolveWorkerMode();
    // Serverless mode has no resident worker to heartbeat between requests, so liveness isn't checked.
    if (mode === "inline" || mode === "external") {
      const [hb] = await db.select().from(systemHeartbeats).where(sql`${systemHeartbeats.name} = 'worker'`);
      checks.worker = hb && Date.now() - hb.lastSeenAt.getTime() < WORKER_STALE_MS ? "ok" : "degraded";
    }
  } catch {
    checks.database = "unavailable";
    return NextResponse.json({ status: "unavailable", checks }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const status = Object.values(checks).every((v) => v === "ok") ? "ok" : "degraded";
  return NextResponse.json({ status, checks }, { headers: { "Cache-Control": "no-store" } });
}
