/**
 * Next.js instrumentation hook (runs once per server process).
 * - Starts the background job worker in-process when AI_WORKER_MODE resolves to "inline"
 *   (default for local development with embedded PGlite, which only one process can open).
 * - Production startup checks (RLS actually enforced for the database role).
 * - Reports unexpected server-rendering / route errors through the scrubbed error reporter.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { runStartupChecks } = await import("@/server/observability/startup");
  await runStartupChecks();
  const mode = process.env.AI_WORKER_MODE || (process.env.DATABASE_URL ? "external" : "inline");
  if (mode !== "inline") return;
  const { startWorkerLoop } = await import("@/server/modules/ai/worker");
  startWorkerLoop({ intervalMs: Number(process.env.WORKER_POLL_MS) || 3000 });
}

export async function onRequestError(
  err: unknown,
  request: { path: string; method: string; headers: Record<string, string | string[] | undefined> },
  context: { routerKind: string; routePath: string; routeType: string },
) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Expected control flow (redirect/notFound) is not an error.
  const digest = (err as { digest?: string } | null)?.digest ?? "";
  if (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_HTTP_ERROR_FALLBACK")) return;
  const { reportError } = await import("@/server/observability");
  const rid = request.headers["x-request-id"];
  reportError(err, { source: context.routeType === "route" ? "api" : "page", route: context.routePath, method: request.method, requestId: typeof rid === "string" ? rid : undefined });
}
