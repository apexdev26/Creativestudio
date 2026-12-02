import "server-only";
import { and, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/server/db/client";
import { auditLogs } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorize } from "@/server/modules/rbac/access";

const SECRET_KEY = /pass(word)?|token|secret|api[_-]?key|authorization|cookie/i;

/** Recursively replace secret-looking fields so they never land in the audit trail. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) ? "[REDACTED]" : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

/** Return only the fields that changed between two objects (for compact previous/new values). */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>) {
  const prev: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    const a = before[k];
    const b = after[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      prev[k] = a;
      next[k] = b;
    }
  }
  return { prev, next, changed: Object.keys(next).length > 0 };
}

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  companyId?: string | null;
  previousValue?: unknown;
  newValue?: unknown;
  status?: "success" | "failure";
}

/** Write an audit record. Pass a transaction to make it atomic with the change being audited. */
export async function recordAudit(
  ctx: Pick<AuthContext, "organizationId" | "userId" | "email" | "ip" | "userAgent"> | null,
  entry: AuditEntry & { organizationId?: string },
  db?: DbOrTx,
) {
  const conn = db ?? (await getDb());
  const organizationId = entry.organizationId ?? ctx?.organizationId;
  if (!organizationId) throw new Error("audit requires organizationId");
  await conn.insert(auditLogs).values({
    organizationId,
    companyId: entry.companyId ?? null,
    userId: ctx?.userId ?? null,
    actorEmail: ctx?.email ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    previousValue: entry.previousValue === undefined ? null : redact(entry.previousValue),
    newValue: entry.newValue === undefined ? null : redact(entry.newValue),
    status: entry.status ?? "success",
    ipAddress: ctx?.ip ?? null,
    userAgent: ctx?.userAgent?.slice(0, 512) ?? null,
  });
}

export interface AuditQuery {
  companyId?: string;
  userId?: string;
  entityType?: string;
  action?: string;
  status?: "success" | "failure";
  from?: Date;
  to?: Date;
  q?: string;
  page?: number;
  pageSize?: number;
}

export async function listAuditLogs(ctx: AuthContext, query: AuditQuery) {
  await authorize(ctx, "audit.view");
  const db = await getDb();
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 25));
  const conds: SQL[] = [eq(auditLogs.organizationId, ctx.organizationId)];
  if (query.companyId === "none") conds.push(isNull(auditLogs.companyId));
  else if (query.companyId) conds.push(eq(auditLogs.companyId, query.companyId));
  if (query.userId) conds.push(eq(auditLogs.userId, query.userId));
  if (query.entityType) conds.push(eq(auditLogs.entityType, query.entityType));
  if (query.action) conds.push(eq(auditLogs.action, query.action));
  if (query.status) conds.push(eq(auditLogs.status, query.status));
  if (query.from) conds.push(gte(auditLogs.createdAt, query.from));
  if (query.to) conds.push(lte(auditLogs.createdAt, query.to));
  if (query.q) {
    const like = `%${query.q.replace(/[%_\\]/g, "\\$&")}%`;
    conds.push(or(ilike(auditLogs.action, like), ilike(auditLogs.actorEmail, like), ilike(auditLogs.entityId, like))!);
  }
  const where = and(...conds);
  const [rows, [{ count } = { count: 0 }]] = await Promise.all([
    db
      .select()
      .from(auditLogs)
      .where(where)
      .orderBy(desc(auditLogs.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ count: sql<number>`count(*)::int` }).from(auditLogs).where(where),
  ]);
  return { items: rows, page, pageSize, total: count };
}

/** Recent activity for dashboards, restricted to companies the caller can see. */
export async function recentActivity(ctx: AuthContext, companyIds: "all" | string[], limit = 10) {
  const db = await getDb();
  const conds: SQL[] = [eq(auditLogs.organizationId, ctx.organizationId), eq(auditLogs.status, "success")];
  if (companyIds !== "all") {
    if (companyIds.length === 0) return [];
    conds.push(inArray(auditLogs.companyId, companyIds));
  }
  return db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      companyId: auditLogs.companyId,
      actorEmail: auditLogs.actorEmail,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(and(...conds))
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);
}
