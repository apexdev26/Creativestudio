import "server-only";
import { sql } from "drizzle-orm";
import { AppError } from "./errors";
import { rateLimitStore } from "@/server/config/env";

/**
 * Rate limiter with two stores:
 * - memory: sliding window per server instance (default without DATABASE_URL — local dev, tests);
 * - database: fixed-window counters in Postgres (`rate_limit_buckets`), shared by every app instance
 *   (default with DATABASE_URL). One upsert per check; no Redis needed.
 * If the database store fails, the check falls back to memory rather than blocking all traffic.
 */
type Bucket = { hits: number[] };
const g = globalThis as unknown as { __apexRate?: Map<string, Bucket> };
const store: Map<string, Bucket> = (g.__apexRate ??= new Map());
const MAX_KEYS = 50_000;

export interface RateLimitRule {
  /** Logical bucket name, e.g. "login". */
  name: string;
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  ok: boolean;
  retryAfterSec: number;
}

export function checkRateLimitMemory(rule: RateLimitRule, identity: string): RateLimitResult {
  const key = `${rule.name}:${identity}`;
  const now = Date.now();
  let b = store.get(key);
  if (b) {
    store.delete(key); // re-insert below → Map order doubles as LRU order
  } else {
    // Evict the least recently used keys instead of clearing everything (which would reset all limits).
    while (store.size >= MAX_KEYS) store.delete(store.keys().next().value!);
    b = { hits: [] };
  }
  store.set(key, b);
  b.hits = b.hits.filter((t) => now - t < rule.windowMs);
  if (b.hits.length >= rule.limit) {
    const retryAfterSec = Math.ceil((rule.windowMs - (now - b.hits[0]!)) / 1000);
    return { ok: false, retryAfterSec };
  }
  b.hits.push(now);
  return { ok: true, retryAfterSec: 0 };
}

export async function checkRateLimitDatabase(rule: RateLimitRule, identity: string): Promise<RateLimitResult> {
  const { getDb } = await import("@/server/db/client");
  const db = await getDb();
  const now = Date.now();
  const windowStart = new Date(Math.floor(now / rule.windowMs) * rule.windowMs);
  const expiresAt = new Date(windowStart.getTime() + rule.windowMs);
  const key = `${rule.name}:${identity}`.slice(0, 300);
  const res = await db.execute(sql`
    insert into rate_limit_buckets (key, window_start, count, expires_at)
    values (${key}, ${windowStart.toISOString()}, 1, ${expiresAt.toISOString()})
    on conflict (key, window_start) do update set count = rate_limit_buckets.count + 1
    returning count`);
  const rows = ((res as unknown as { rows?: { count: number }[] }).rows ?? (res as unknown as { count: number }[])) as { count: number }[];
  const count = Number(rows[0]?.count ?? 1);
  if (count > rule.limit) return { ok: false, retryAfterSec: Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000)) };
  return { ok: true, retryAfterSec: 0 };
}

export async function checkRateLimit(rule: RateLimitRule, identity: string): Promise<RateLimitResult> {
  if (rateLimitStore() === "database") {
    try {
      return await checkRateLimitDatabase(rule, identity);
    } catch (e) {
      console.error("[rate-limit] database store failed, using memory", e instanceof Error ? e.message : e);
    }
  }
  return checkRateLimitMemory(rule, identity);
}

export async function enforceRateLimit(rule: RateLimitRule, identity: string) {
  const r = await checkRateLimit(rule, identity);
  if (!r.ok) throw new AppError("rate_limited", "Too many requests. Please slow down.", { retryAfterSec: r.retryAfterSec });
}

export const RATE_LIMITS = {
  login: { name: "login", limit: 10, windowMs: 15 * 60_000 },
  setup: { name: "setup", limit: 5, windowMs: 15 * 60_000 },
  invite: { name: "invite-accept", limit: 10, windowMs: 15 * 60_000 },
  signup: { name: "signup", limit: 5, windowMs: 60 * 60_000 },
  passwordReset: { name: "password-reset", limit: 5, windowMs: 15 * 60_000 },
  emailTest: { name: "email-test", limit: 10, windowMs: 15 * 60_000 },
  apiRead: { name: "api-read", limit: 600, windowMs: 60_000 },
  apiWrite: { name: "api-write", limit: 120, windowMs: 60_000 },
} satisfies Record<string, RateLimitRule>;

export function resetRateLimits() {
  store.clear();
}

export async function purgeRateLimitBuckets() {
  const { getDb } = await import("@/server/db/client");
  const db = await getDb();
  await db.execute(sql`delete from rate_limit_buckets where expires_at < now()`);
}
