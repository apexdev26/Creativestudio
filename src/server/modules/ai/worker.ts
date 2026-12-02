import "server-only";
import { randomUUID } from "node:crypto";
import { runWorkerOnce } from "./jobs";
import { scheduleMetaSyncs } from "@/server/modules/meta/sync";
import { expireRecommendations, scheduleAutomations } from "@/server/modules/automation/engine";

const SCHEDULE_EVERY_MS = 10 * 60_000;
const HEARTBEAT_EVERY_MS = 30_000;

/** Liveness record read by /api/health/ready (a stale heartbeat means no worker is processing jobs). */
export async function heartbeat(workerId: string) {
  const { getDb } = await import("@/server/db/client");
  const { systemHeartbeats } = await import("@/server/db/schema");
  const db = await getDb();
  const info = { workerId, pid: process.pid };
  await db.insert(systemHeartbeats).values({ name: "worker", lastSeenAt: new Date(), info }).onConflictDoUpdate({ target: systemHeartbeats.name, set: { lastSeenAt: new Date(), info } });
}

/**
 * Housekeeping: expired sessions, reset links and rate-limit windows; approval due-date reminders and
 * escalations; purge of long-deleted media. Each task is independent — one failing doesn't skip the rest.
 */
export async function runMaintenance() {
  const { purgeExpiredSessions } = await import("@/server/modules/auth/service");
  const { purgeAuthArtifacts } = await import("@/server/modules/auth/account");
  const { purgeRateLimitBuckets } = await import("@/server/http/rate-limit");
  const { processApprovalDeadlines } = await import("@/server/modules/approvals/reminders");
  const { purgeDeletedMedia } = await import("@/server/modules/media/purge");
  const { reportError } = await import("@/server/observability");
  const tasks: [string, () => Promise<unknown>][] = [
    ["sessions", purgeExpiredSessions],
    ["auth", purgeAuthArtifacts],
    ["rate-limits", purgeRateLimitBuckets],
    ["approval-deadlines", () => processApprovalDeadlines()],
    ["media-purge", () => purgeDeletedMedia()],
  ];
  for (const [name, run] of tasks) {
    try {
      await run();
    } catch (e) {
      reportError(e, { source: "worker", extra: { task: name } });
    }
  }
}

type LoopState = { timer?: ReturnType<typeof setTimeout>; running: boolean; stopped: boolean; id: string };
const g = globalThis as unknown as { __apexWorker?: LoopState };

/**
 * Polling worker loop. Safe to run in several processes at once (jobs are claimed with SKIP LOCKED).
 * Started by `npm run worker` in production, or inside the dev server when AI_WORKER_MODE=inline.
 */
export function startWorkerLoop(opts: { intervalMs?: number; batch?: number; log?: (m: string) => void } = {}) {
  if (g.__apexWorker && !g.__apexWorker.stopped) return g.__apexWorker;
  const state: LoopState = { running: false, stopped: false, id: `worker-${process.pid}-${randomUUID().slice(0, 6)}` };
  g.__apexWorker = state;
  const interval = opts.intervalMs ?? 3000;
  const log = opts.log ?? ((m: string) => console.log(`[worker] ${m}`));
  let lastSchedule = 0;
  let lastHeartbeat = 0;
  const tick = async () => {
    if (state.stopped) return;
    state.running = true;
    try {
      const due = await scheduleAutomations().catch((e) => (log(`automation scheduling failed: ${e instanceof Error ? e.message : e}`), 0));
      if (due) log(`queued ${due} scheduled automation run(s)`);
      if (Date.now() - lastHeartbeat > HEARTBEAT_EVERY_MS) {
        lastHeartbeat = Date.now();
        await heartbeat(state.id).catch(() => undefined);
      }
      if (Date.now() - lastSchedule > SCHEDULE_EVERY_MS) {
        await expireRecommendations().catch(() => undefined);
        await runMaintenance().catch((e) => log(`maintenance failed: ${e instanceof Error ? e.message : e}`));
        lastSchedule = Date.now();
        const queued = await scheduleMetaSyncs().catch(() => 0);
        if (queued) log(`queued ${queued} scheduled Meta sync(s)`);
      }
      const n = await runWorkerOnce(state.id, opts.batch ?? 5);
      if (n) log(`processed ${n} job(s)`);
    } catch (e) {
      log(`tick failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      state.running = false;
      if (!state.stopped) state.timer = setTimeout(tick, interval);
    }
  };
  state.timer = setTimeout(tick, 500);
  log(`started (${state.id}, every ${interval}ms)`);
  return state;
}

export async function stopWorkerLoop() {
  const s = g.__apexWorker;
  if (!s) return;
  s.stopped = true;
  if (s.timer) clearTimeout(s.timer);
  while (s.running) await new Promise((r) => setTimeout(r, 100));
}
