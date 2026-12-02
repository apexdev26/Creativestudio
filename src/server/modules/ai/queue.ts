import "server-only";
import { getDb, type DbOrTx } from "@/server/db/client";
import { aiGenerationJobs, type AiProviderKey } from "@/server/db/schema";

/** Low-level enqueue used by internal pipelines (no authorization — callers must authorize first). */
export async function insertJob(
  values: {
    organizationId: string;
    companyId: string | null;
    createdBy: string | null;
    jobType: string;
    input: Record<string, unknown>;
    providerKey?: AiProviderKey | null;
    model?: string | null;
    maxAttempts?: number;
  },
  db?: DbOrTx,
) {
  const conn = db ?? (await getDb());
  const [job] = await conn
    .insert(aiGenerationJobs)
    .values({ ...values, providerKey: values.providerKey ?? null, model: values.model ?? null, status: "queued" })
    .returning();
  return job!;
}
