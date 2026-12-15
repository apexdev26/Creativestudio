import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/server/db/client";
import { notifications, users } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { absoluteLink, emailAvailable, queueEmail, renderEmail } from "@/server/modules/email/service";

export interface NewNotification {
  organizationId: string;
  userId: string;
  companyId?: string | null;
  type: string;
  title: string;
  body?: string | null;
  /** Relative in-app path only (validated) — never an external URL. */
  link?: string | null;
  /** Also send an email copy (only when an email driver is configured and the user hasn't opted out). */
  email?: boolean;
}

function safeLink(link?: string | null) {
  return link && link.startsWith("/") && !link.startsWith("//") ? link : null;
}

/** In-app notification (always) + optional email copy via the background queue. */
export async function notify(items: NewNotification | NewNotification[], db?: DbOrTx) {
  const list = (Array.isArray(items) ? items : [items]).filter(Boolean);
  if (list.length === 0) return;
  const conn = db ?? (await getDb());
  await conn.insert(notifications).values(list.map(({ email: _e, ...n }) => ({ ...n, link: safeLink(n.link) })));
  const emailing = list.filter((n) => n.email);
  if (!emailing.length || !(await emailAvailable(emailing[0]!.organizationId, conn))) return;
  const recipients = await conn
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(inArray(users.id, [...new Set(emailing.map((n) => n.userId))]), eq(users.status, "active"), eq(users.emailNotifications, true), isNull(users.deletedAt)));
  const byId = new Map(recipients.map((r) => [r.id, r.email]));
  for (const n of emailing) {
    const to = byId.get(n.userId);
    if (!to) continue;
    await queueEmail(n.organizationId, { to, ...renderEmail({ title: n.title, body: n.body, link: absoluteLink(safeLink(n.link)) }) }, conn);
  }
}

export async function getNotificationPrefs(ctx: AuthContext) {
  const db = await getDb();
  const [u] = await db.select({ emailNotifications: users.emailNotifications }).from(users).where(eq(users.id, ctx.userId));
  return { emailNotifications: u?.emailNotifications ?? true, emailAvailable: await emailAvailable(ctx.organizationId) };
}

export async function setNotificationPrefs(ctx: AuthContext, prefs: { emailNotifications: boolean }) {
  const db = await getDb();
  await db.update(users).set({ emailNotifications: prefs.emailNotifications }).where(eq(users.id, ctx.userId));
  return getNotificationPrefs(ctx);
}

export async function listNotifications(ctx: AuthContext, opts: { unreadOnly?: boolean; limit?: number } = {}) {
  const db = await getDb();
  const conds = [eq(notifications.userId, ctx.userId), eq(notifications.organizationId, ctx.organizationId)];
  if (opts.unreadOnly) conds.push(isNull(notifications.readAt));
  return db
    .select()
    .from(notifications)
    .where(and(...conds))
    .orderBy(desc(notifications.createdAt))
    .limit(Math.min(200, opts.limit ?? 50));
}

export async function unreadCount(ctx: AuthContext) {
  const db = await getDb();
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, ctx.userId), isNull(notifications.readAt)));
  return r?.n ?? 0;
}

/** Mark specific notifications (or all when ids omitted) as read — only the caller's own. */
export async function markRead(ctx: AuthContext, ids?: string[]) {
  const db = await getDb();
  const conds = [eq(notifications.userId, ctx.userId), isNull(notifications.readAt)];
  if (ids && ids.length) conds.push(inArray(notifications.id, ids));
  const rows = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(...conds))
    .returning({ id: notifications.id });
  return { updated: rows.length };
}
