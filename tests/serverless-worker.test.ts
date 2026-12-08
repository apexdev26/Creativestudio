import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { bootstrapOrg, freshDb } from "./helpers";
import { createFakeAi } from "./fake-ai";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { setAiFetch } from "@/server/modules/ai/providers/types";
import { testProvider, upsertProvider } from "@/server/modules/ai/config";
import { enqueueJob } from "@/server/modules/ai/jobs";
import { createCompany } from "@/server/modules/companies/service";
import { aiGenerationJobs, systemHeartbeats } from "@/server/db/schema";
import { resolveWorkerMode } from "@/server/modules/ai/worker-mode";
import { drainOnce, kickServerlessWorker, serverlessConcurrency } from "@/server/modules/ai/serverless-worker";

describe("worker mode resolution", () => {
  it("prefers an explicit mode, then Vercel → serverless, Postgres → external, PGlite → inline", () => {
    expect(resolveWorkerMode({ AI_WORKER_MODE: "external", VERCEL: "1" })).toBe("external");
    expect(resolveWorkerMode({ AI_WORKER_MODE: "off" })).toBe("off");
    expect(resolveWorkerMode({ VERCEL: "1", DATABASE_URL: "postgres://x" })).toBe("serverless");
    expect(resolveWorkerMode({ DATABASE_URL: "postgres://x" })).toBe("external");
    expect(resolveWorkerMode({})).toBe("inline");
    expect(resolveWorkerMode({ AI_WORKER_MODE: "bogus", DATABASE_URL: "postgres://x" })).toBe("external");
  });

  it("bounds the serverless concurrency setting", () => {
    expect(serverlessConcurrency({})).toBe(2);
    expect(serverlessConcurrency({ WORKER_SERVERLESS_CONCURRENCY: "5" })).toBe(5);
    expect(serverlessConcurrency({ WORKER_SERVERLESS_CONCURRENCY: "0" })).toBe(2);
    expect(serverlessConcurrency({ WORKER_SERVERLESS_CONCURRENCY: "abc" })).toBe(2);
  });
});

describe("serverless draining", () => {
  let db: Db;
  let owner: AuthContext;
  let companyId: string;

  beforeEach(async () => {
    db = await freshDb();
    const ai = createFakeAi();
    setAiFetch(ai.fetchImpl as never);
    ({ owner } = await bootstrapOrg());
    companyId = (await createCompany(owner, { name: "Homecare Ohio" })).id;
    await upsertProvider(owner, { providerKey: "openai", apiKey: "openai-secret-key-1234", isDefault: true, defaultModels: { text: "gpt-test-1" } });
    await testProvider(owner, "openai");
  });
  afterEach(() => {
    setAiFetch(undefined);
    vi.unstubAllEnvs();
  });

  it("processes one queued job per call and records a heartbeat", async () => {
    const a = await enqueueJob(owner, { jobType: "ai.ad_copy", input: { companyId, brief: "Lead gen copy" } });
    const b = await enqueueJob(owner, { jobType: "ai.ad_copy", input: { companyId, brief: "Second brief" } });
    expect(await drainOnce()).toBe(1);
    const rows = await db.select().from(aiGenerationJobs);
    expect(rows.filter((r) => r.status === "completed")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "queued")).toHaveLength(1);
    expect(await drainOnce()).toBe(1);
    for (const id of [a.id, b.id]) {
      const [r] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.id, id));
      expect(r!.status).toBe("completed");
    }
    expect(await db.select().from(systemHeartbeats)).toHaveLength(1);
    expect(await drainOnce()).toBe(0);
  });

  it("does not start a job when the concurrency cap is reached", async () => {
    const a = await enqueueJob(owner, { jobType: "ai.ad_copy", input: { companyId, brief: "Copy A" } });
    const b = await enqueueJob(owner, { jobType: "ai.ad_copy", input: { companyId, brief: "Copy B" } });
    await db.update(aiGenerationJobs).set({ status: "processing", lockedAt: new Date(), lockedBy: "other" }).where(eq(aiGenerationJobs.id, a.id));
    expect(await drainOnce(1)).toBe(0);
    const [still] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.id, b.id));
    expect(still!.status).toBe("queued");
    expect(await drainOnce(2)).toBe(1);
  });

  it("kick is a no-op outside serverless mode and never throws outside a request", () => {
    vi.stubEnv("AI_WORKER_MODE", "external");
    expect(kickServerlessWorker()).toBe(false);
    vi.stubEnv("AI_WORKER_MODE", "serverless");
    expect(() => kickServerlessWorker()).not.toThrow();
  });
});
