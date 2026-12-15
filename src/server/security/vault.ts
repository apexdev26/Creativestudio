import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { getDb, type DbOrTx, type Tx } from "@/server/db/client";
import { secretVault, type SecretOwnerType } from "@/server/db/schema";
import { decryptSecret, encryptSecret } from "./crypto";

/**
 * Secret vault on top of Postgres Row-Level Security.
 *
 * `secret_vault` rows are only visible inside a transaction that has set `app.org_id` to the row's
 * organization (migration 0008: ENABLE + FORCE RLS). Every read/write here goes through `withOrgScope`,
 * so a query bug elsewhere (a missing organization filter, a stray join) cannot return another tenant's
 * secrets — the database itself hides them. Values are additionally AES-256-GCM encrypted with an AAD
 * bound to the owning record.
 */

/** Run `fn` in a transaction scoped to one organization (sets app.org_id for RLS policies). */
export async function withOrgScope<T>(organizationId: string, fn: (tx: Tx) => Promise<T>, db?: DbOrTx): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(organizationId)) throw new Error("withOrgScope: invalid organization id");
  const d = db ?? (await getDb());
  return d.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${organizationId}, true)`);
    return fn(tx);
  });
}

/** AAD per secret kind (kept identical to the pre-vault values so existing ciphertexts stay valid). */
export function secretAad(ownerType: SecretOwnerType, organizationId: string, ownerId: string, extra?: string): string {
  switch (ownerType) {
    case "meta_connection":
      return organizationId;
    case "ai_provider":
      return `${organizationId}:ai:${extra}`;
    case "user_mfa":
    case "user_mfa_pending":
      return `${organizationId}:mfa:${ownerId}`;
    case "email_smtp":
      return `${organizationId}:smtp:${ownerId}`;
  }
}

export interface SecretRef {
  organizationId: string;
  ownerType: SecretOwnerType;
  ownerId: string;
  /** Extra AAD component (AI provider key). */
  aadExtra?: string;
}

export async function putSecret(ref: SecretRef, plaintext: string, db?: DbOrTx) {
  const ciphertext = encryptSecret(plaintext, secretAad(ref.ownerType, ref.organizationId, ref.ownerId, ref.aadExtra));
  await withOrgScope(
    ref.organizationId,
    (tx) =>
      tx
        .insert(secretVault)
        .values({ organizationId: ref.organizationId, ownerType: ref.ownerType, ownerId: ref.ownerId, ciphertext })
        .onConflictDoUpdate({ target: [secretVault.ownerType, secretVault.ownerId], set: { ciphertext, updatedAt: new Date() } }),
    db,
  );
}

/** Decrypted secret, or null when none is stored (or it belongs to another organization). */
export async function getSecret(ref: SecretRef, db?: DbOrTx): Promise<string | null> {
  const row = await withOrgScope(
    ref.organizationId,
    async (tx) => {
      const [r] = await tx
        .select({ ciphertext: secretVault.ciphertext })
        .from(secretVault)
        .where(and(eq(secretVault.ownerType, ref.ownerType), eq(secretVault.ownerId, ref.ownerId)));
      return r ?? null;
    },
    db,
  );
  return row ? decryptSecret(row.ciphertext, secretAad(ref.ownerType, ref.organizationId, ref.ownerId, ref.aadExtra)) : null;
}

export async function deleteSecret(ref: Omit<SecretRef, "aadExtra">, db?: DbOrTx) {
  await withOrgScope(
    ref.organizationId,
    (tx) => tx.delete(secretVault).where(and(eq(secretVault.ownerType, ref.ownerType), eq(secretVault.ownerId, ref.ownerId))),
    db,
  );
}
