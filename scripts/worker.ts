/**
 * Background worker process (production). Run one or more instances alongside the web app:
 *   npm run worker
 * Requires DATABASE_URL (PostgreSQL). With embedded PGlite, use AI_WORKER_MODE=inline instead
 * (the dev server runs the worker in-process because PGlite allows a single process).
 */
import "./load-env";
import { env } from "@/server/config/env";
import { closeDb } from "@/server/db/client";
import { startWorkerLoop, stopWorkerLoop } from "@/server/modules/ai/worker";
import { runStartupChecks } from "@/server/observability/startup";
import { reportError } from "@/server/observability";

const e = env();
if (!e.DATABASE_URL) {
  console.error("✖ The standalone worker needs DATABASE_URL. For local PGlite, the dev server runs the worker inline (AI_WORKER_MODE=inline).");
  process.exit(1);
}
await runStartupChecks();
startWorkerLoop({ intervalMs: e.WORKER_POLL_MS });
process.on("unhandledRejection", (err) => reportError(err, { source: "worker" }));

const shutdown = async (signal: string) => {
  console.log(`[worker] ${signal} received, finishing current job…`);
  await stopWorkerLoop();
  await closeDb();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
