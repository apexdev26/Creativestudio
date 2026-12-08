/**
 * Where background jobs run.
 * - inline: a polling loop inside the web server (local dev with embedded PGlite)
 * - external: a separate long-running `npm run worker` process (Docker / VM / container platforms)
 * - serverless: no long-running process (Vercel). Jobs are processed right after the API request or
 *   status poll that touches them, via `after()`; a scheduled cron call covers housekeeping.
 * - off: nothing processes jobs
 *
 * An explicit AI_WORKER_MODE always wins. Otherwise Vercel → serverless, Postgres → external, PGlite → inline.
 */
export type WorkerMode = "inline" | "external" | "serverless" | "off";

export function resolveWorkerMode(e: Partial<Record<string, string | undefined>> = process.env): WorkerMode {
  const explicit = e.AI_WORKER_MODE;
  if (explicit === "inline" || explicit === "external" || explicit === "serverless" || explicit === "off") return explicit;
  if (e.VERCEL) return "serverless";
  return e.DATABASE_URL ? "external" : "inline";
}
