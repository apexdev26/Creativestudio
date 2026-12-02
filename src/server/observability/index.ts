import "server-only";
import { randomUUID } from "node:crypto";

/**
 * Error monitoring + structured logging without a vendor SDK.
 *
 * - `log()` writes one JSON line per event in production (pretty text in development), so any log
 *   platform (CloudWatch, Datadog, Render/Fly/Railway logs) can index it.
 * - `reportError()` logs the error and, when SENTRY_DSN is set, sends it to Sentry's envelope endpoint.
 *   Everything is scrubbed first: secrets (tokens, keys, passwords, cookies), email addresses and
 *   query strings never leave the server. User ids/org ids are included as opaque identifiers only.
 * - Reporting never throws and never blocks the request for long (2 s timeout, fire-and-forget).
 */

type Level = "debug" | "info" | "warn" | "error";

export interface ErrorContext {
  source: "api" | "page" | "worker" | "job" | "startup" | "automation";
  requestId?: string;
  route?: string;
  method?: string;
  userId?: string;
  organizationId?: string;
  jobType?: string;
  extra?: Record<string, unknown>;
}

const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|authorization|cookie|session|dsn|ciphertext|credential|private/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const LONG_TOKEN = /\b[A-Za-z0-9_-]{32,}\b/g;
const QUERY_SECRET = /((?:^|[?&\s,;(])(?:token|access_token|code|state|key|api_key|secret|password|signature|sig)=)[^&\s"',;)]+/gi;

/** Redact secrets and personal data from strings/objects before they are logged or sent anywhere. */
export function scrub(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[depth]";
  if (typeof value === "string") {
    return value.replace(QUERY_SECRET, "$1[redacted]").replace(BEARER, "$1 [redacted]").replace(EMAIL, "[email]").replace(LONG_TOKEN, "[redacted]").slice(0, 4000);
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => scrub(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      out[k] = SECRET_KEY.test(k) ? "[redacted]" : scrub(v, depth + 1);
    }
    return out;
  }
  return value;
}

function format(): "json" | "pretty" {
  return (process.env.LOG_FORMAT as "json" | "pretty" | undefined) ?? (process.env.NODE_ENV === "production" ? "json" : "pretty");
}

export function log(level: Level, message: string, fields: Record<string, unknown> = {}) {
  if (process.env.NODE_ENV === "test" && level !== "error") return;
  const safe = scrub(fields) as Record<string, unknown>;
  const line =
    format() === "json"
      ? JSON.stringify({ ts: new Date().toISOString(), level, msg: scrub(message), ...safe })
      : `[${level}] ${scrub(message)}${Object.keys(safe).length ? ` ${JSON.stringify(safe)}` : ""}`;
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}

export function newRequestId(incoming?: string | null) {
  return incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
}

// ── Sentry transport ────────────────────────────────────────────────────────────

export function parseDsn(dsn: string): { endpoint: string; publicKey: string } | null {
  try {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/^\/+/, "").split("/").pop();
    if (!u.username || !projectId || !/^\d+$/.test(projectId) || u.protocol !== "https:") return null;
    const basePath = u.pathname.replace(/\/?\d+\/?$/, "");
    return { endpoint: `${u.protocol}//${u.host}${basePath}/api/${projectId}/envelope/`, publicKey: u.username };
  } catch {
    return null;
  }
}

type Transport = (endpoint: string, headers: Record<string, string>, body: string) => Promise<void>;
const defaultTransport: Transport = async (endpoint, headers, body) => {
  await fetch(endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(2000) });
};
let transport: Transport = defaultTransport;
/** Test hook: capture outgoing error reports. */
export function setErrorTransport(t: Transport | undefined) {
  transport = t ?? defaultTransport;
}

function stackFrames(err: Error) {
  return (err.stack ?? "")
    .split("\n")
    .slice(1, 30)
    .map((l) => l.trim().replace(/^at\s+/, ""))
    .map((l) => {
      const m = l.match(/^(.*?)\s*\(?((?:[A-Za-z]:)?[^():]+):(\d+):(\d+)\)?$/);
      return m ? { function: m[1] || "?", filename: scrub(m[2]) as string, lineno: Number(m[3]), colno: Number(m[4]), in_app: !/node_modules/.test(m[2]!) } : { function: scrub(l) as string };
    })
    .reverse();
}

export function buildSentryEnvelope(err: unknown, ctx: ErrorContext, dsn: string) {
  const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : "Non-error thrown");
  const eventId = randomUUID().replace(/-/g, "");
  const event = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: "node",
    level: "error",
    environment: process.env.APP_ENVIRONMENT || process.env.NODE_ENV || "development",
    release: process.env.APP_RELEASE || undefined,
    server_name: undefined,
    tags: { source: ctx.source, ...(ctx.route ? { route: ctx.route } : {}), ...(ctx.method ? { method: ctx.method } : {}), ...(ctx.jobType ? { job_type: ctx.jobType } : {}) },
    user: ctx.userId ? { id: ctx.userId } : undefined,
    contexts: { app: { organization_id: ctx.organizationId, request_id: ctx.requestId } },
    extra: ctx.extra ? scrub(ctx.extra) : undefined,
    exception: { values: [{ type: e.name || "Error", value: scrub(e.message) as string, stacktrace: { frames: stackFrames(e) } }] },
  };
  const header = { event_id: eventId, sent_at: new Date().toISOString() };
  return { eventId, body: `${JSON.stringify(header)}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}` };
}

/** Log + (optionally) forward an unexpected error. Never throws. */
export function reportError(err: unknown, ctx: ErrorContext): string | null {
  try {
    const e = err instanceof Error ? err : null;
    log("error", e?.message ?? String(err), { source: ctx.source, requestId: ctx.requestId, route: ctx.route, method: ctx.method, userId: ctx.userId, organizationId: ctx.organizationId, jobType: ctx.jobType, error: e?.name, stack: e?.stack?.split("\n").slice(0, 8).join(" | ") });
    const dsn = process.env.SENTRY_DSN;
    if (!dsn) return null;
    const parsed = parseDsn(dsn);
    if (!parsed) return null;
    const { eventId, body } = buildSentryEnvelope(err, ctx, dsn);
    const auth = `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=apex-ads/1.0`;
    void transport(parsed.endpoint, { "Content-Type": "application/x-sentry-envelope", "X-Sentry-Auth": auth }, body).catch(() => undefined);
    return eventId;
  } catch {
    return null;
  }
}
