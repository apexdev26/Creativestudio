import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { aiGenerationJobs, aiProviderConfigs, organizations, secretVault } from "@/server/db/schema";
import { env } from "@/server/config/env";
import { decryptSecretWithInfo, encryptSecret } from "./crypto";
import { secretAad, withOrgScope } from "./vault";

export interface RotationReport {
  organizations: number;
  vaultChecked: number;
  vaultReencrypted: number;
  emailJobsReencrypted: number;
  failures: { kind: string; id: string; error: string }[];
}

/**
 * Re-encrypt every stored secret that still uses ENCRYPTION_KEY_PREVIOUS with the current ENCRYPTION_KEY.
 * Idempotent: values already on the current key are left alone. Works organization by organization
 * through the RLS scope, so it needs no privileged database role. After it reports zero remaining
 * values, remove ENCRYPTION_KEY_PREVIOUS from the environment.
 */
export async function rotateSecrets(opts: { dryRun?: boolean } = {}): Promise<RotationReport> {
  if (!env().ENCRYPTION_KEY_PREVIOUS) throw new Error("Set ENCRYPTION_KEY_PREVIOUS (the old key) and ENCRYPTION_KEY (the new key) first.");
  const db = await getDb();
  const report: RotationReport = { organizations: 0, vaultChecked: 0, vaultReencrypted: 0, emailJobsReencrypted: 0, failures: [] };
  const orgs = await db.select({ id: organizations.id }).from(organizations);
  for (const org of orgs) {
    report.organizations++;
    const providers = new Map((await db.select({ id: aiProviderConfigs.id, key: aiProviderConfigs.providerKey }).from(aiProviderConfigs).where(eq(aiProviderConfigs.organizationId, org.id))).map((p) => [p.id, p.key]));
    await withOrgScope(org.id, async (tx) => {
      const rows = await tx.select().from(secretVault);
      for (const r of rows) {
        report.vaultChecked++;
        try {
          const aad = secretAad(r.ownerType, r.organizationId, r.ownerId, providers.get(r.ownerId));
          const { plaintext, usedPreviousKey } = decryptSecretWithInfo(r.ciphertext, aad);
          if (!usedPreviousKey) continue;
          report.vaultReencrypted++;
          if (!opts.dryRun) await tx.update(secretVault).set({ ciphertext: encryptSecret(plaintext, aad), updatedAt: new Date() }).where(eq(secretVault.id, r.id));
        } catch (e) {
          report.failures.push({ kind: r.ownerType, id: r.id, error: e instanceof Error ? e.message : String(e) });
        }
      }
    });
    // Queued emails carry an encrypted payload until delivered.
    const jobs = await db
      .select({ id: aiGenerationJobs.id, input: aiGenerationJobs.input })
      .from(aiGenerationJobs)
      .where(and(eq(aiGenerationJobs.organizationId, org.id), eq(aiGenerationJobs.jobType, "email.send"), inArray(aiGenerationJobs.status, ["queued", "processing"]), sql`${aiGenerationJobs.input} ->> 'enc' is not null`));
    for (const j of jobs) {
      const enc = (j.input as { enc?: string }).enc;
      if (!enc) continue;
      try {
        const aad = `email:${org.id}`;
        const { plaintext, usedPreviousKey } = decryptSecretWithInfo(enc, aad);
        if (!usedPreviousKey) continue;
        report.emailJobsReencrypted++;
        if (!opts.dryRun) await db.update(aiGenerationJobs).set({ input: { ...(j.input as object), enc: encryptSecret(plaintext, aad) } }).where(eq(aiGenerationJobs.id, j.id));
      } catch (e) {
        report.failures.push({ kind: "email.send", id: j.id, error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return report;
}
