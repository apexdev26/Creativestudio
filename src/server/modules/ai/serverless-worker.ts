import "server-only";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { eq, sql } from "drizzle-orm";
import { resolveWorkerMode } from "./worker-mode";

/**
 * Serverless job processing (AI_WORKER_MODE=serverless, the default on Vercel).
 *
 * There is no long-running worker on serverless hosts, so queued jobs are drained in the background
 * of ordinary requests: after any successful state-changing API call and on every status poll from
 * pages that show running work (/api/ai/worker/kick). `after()` keeps the function alive until the
 * work finishes (bounded by the function's max duration).
 *
 * Safety: jobs are claimed with FOR UPDATE SKIP LOCKED, so concurrent invocations never run the same
 * job. At most WORKER_SERVERLESS_CONCURRENCY jobs run at once across all invocations, and each
 * invocation processes one job, keeping it well inside the function time limit. A job whose
 * invocation is killed mid-run is returned to the queue by the existing stale-lock recovery.
 */

const DEFAULT_CONCURRENCY = 2;

export function serverlessConcurrency(e: Partial<Record<string, string | undefined>> = process.env) {
  const n = Number(e.WORKER_SERVERLESS_CONCURRENCY);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : DEFAULT_CONCURRENCY;
}

/** Processes at most one ready job if fewer than the concurrency cap are running. Returns jobs processed. */
export async function drainOnce(cap = serverlessConcurrency()): Promise<number> {
  const { getDb } = await import("@/server/db/client");
  const { aiGenerationJobs } = await import("@/server/db/schema");
  const { runWorkerOnce } = await import("./jobs");
  const { heartbeat } = await import("./worker");
  const { scheduleAutomations } = await import("@/server/modules/automation/engine");
  const db = await getDb();
  const id = `serverless-${randomUUID().slice(0, 8)}`;
  await heartbeat(id).catch(() => undefined);
  await scheduleAutomations().catch(() => 0);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(aiGenerationJobs)
    .where(eq(aiGenerationJobs.status, "processing"));
  if ((row?.n ?? 0) >= cap) return 0;
  return runWorkerOnce(id, 1);
}

/**
 * Schedule a background drain for the current request (no-op outside serverless mode).
 * Never throws: failures are reported and the job stays queued for the next request.
 */
export function kickServerlessWorker() {
  if (resolveWorkerMode() !== "serverless") return false;
  try {
    after(async () => {
      try {
        await drainOnce();
      } catch (e) {
        const { reportError } = await import("@/server/observability");
        reportError(e, { source: "worker", extra: { task: "serverless-drain" } });
      }
    });
    return true;
  } catch {
    // Called outside a request scope (e.g. scripts/tests): nothing to attach the work to.
    return false;
  }
}
