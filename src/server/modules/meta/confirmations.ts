import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { metaActionConfirmations } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { generateToken, hashToken } from "@/server/security/tokens";
import { AppError } from "@/server/http/errors";

const TTL_MS = 10 * 60_000;

/** Deterministic JSON (sorted keys) so the same logical payload always hashes the same. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}
const payloadHash = (action: string, payload: unknown) => createHash("sha256").update(`${action}|${canonical(payload)}`).digest("hex");

/** Issue a one-time token for a spend-affecting action, bound to user, action and exact payload. */
export async function issueConfirmation(ctx: AuthContext, action: string, payload: unknown, summary: Record<string, unknown>) {
  const db = await getDb();
  await db.delete(metaActionConfirmations).where(lt(metaActionConfirmations.expiresAt, new Date()));
  const token = generateToken();
  const expiresAt = new Date(Date.now() + TTL_MS);
  await db.insert(metaActionConfirmations).values({
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    tokenHash: hashToken(token),
    action,
    payloadHash: payloadHash(action, payload),
    summary,
    expiresAt,
  });
  return { confirmationToken: token, expiresAt };
}

/** Atomically consume a confirmation. Fails if expired, reused, issued to someone else or for a different payload. */
export async function consumeConfirmation(ctx: AuthContext, token: string, action: string, payload: unknown) {
  const db = await getDb();
  const [row] = await db
    .update(metaActionConfirmations)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(metaActionConfirmations.tokenHash, hashToken(token)),
        eq(metaActionConfirmations.userId, ctx.userId),
        eq(metaActionConfirmations.organizationId, ctx.organizationId),
        eq(metaActionConfirmations.action, action),
        eq(metaActionConfirmations.payloadHash, payloadHash(action, payload)),
        isNull(metaActionConfirmations.usedAt),
        gt(metaActionConfirmations.expiresAt, new Date()),
      ),
    )
    .returning({ id: metaActionConfirmations.id });
  if (!row) throw new AppError("conflict", "Confirmation is invalid, expired, already used, or does not match this exact change. Review and confirm again.");
}
