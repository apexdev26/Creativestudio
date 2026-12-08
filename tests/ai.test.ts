import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addMember, bootstrapOrg, freshDb } from "./helpers";
import { createFakeAi } from "./fake-ai";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { setAiFetch } from "@/server/modules/ai/providers/types";
import { listModels, listProviders, testProvider, upsertProvider } from "@/server/modules/ai/config";
import { analyzeCreative, enhancePrompt, generateAdCopy } from "@/server/modules/ai/tasks";
import { cancelJob, enqueueJob, getJobImage, listJobs, retryJob, runWorkerOnce } from "@/server/modules/ai/jobs";
import { usageSummary } from "@/server/modules/ai/runtime";
import { createCompany, updateCompany, upsertBrand } from "@/server/modules/companies/service";
import { updateMember } from "@/server/modules/members/service";
import { aiGenerationJobs, aiProviderConfigs, aiUsageRecords, secretVault } from "@/server/db/schema";
import { withOrgScope } from "@/server/security/vault";

let db: Db;
let ai: ReturnType<typeof createFakeAi>;
let owner: AuthContext;
let companyId: string;

beforeEach(async () => {
  db = await freshDb();
  ai = createFakeAi();
  setAiFetch(ai.fetchImpl as never);
  ({ owner } = await bootstrapOrg());
  const c = await createCompany(owner, { name: "Homecare Ohio", industry: "Home care", website: "https://example.com" });
  await upsertBrand(owner, c.id, { disclaimers: "Licensed in OH.", toneOfVoice: "Warm" });
  companyId = c.id;
});
afterEach(() => setAiFetch(undefined));

async function connect(provider: "anthropic" | "openai" | "gemini", extra: Record<string, unknown> = {}) {
  await upsertProvider(owner, { providerKey: provider, apiKey: `${provider}-secret-key-1234`, ...extra });
  return testProvider(owner, provider);
}

describe("provider configuration", () => {
  it("stores keys encrypted, never returns them, and discovers models", async () => {
    const dto = await upsertProvider(owner, { providerKey: "anthropic", apiKey: "sk-ant-very-secret-ABCD", isDefault: true });
    expect(dto.keyHint).toBe("••••ABCD");
    expect(JSON.stringify(dto)).not.toContain("very-secret");
    const [row] = await db.select().from(aiProviderConfigs);
    expect(JSON.stringify(row)).not.toContain("very-secret");
    // The key lives in the RLS vault: invisible without the org scope, ciphertext only within it.
    expect(await db.select().from(secretVault)).toHaveLength(0);
    const vault = await withOrgScope(owner.organizationId, (tx) => tx.select().from(secretVault));
    expect(vault).toHaveLength(1);
    expect(vault[0]!.ciphertext).not.toContain("very-secret");
    expect(row!.defaultModels).toEqual({ text: "claude-opus-5-5", analysis: "claude-opus-5-5" });

    const res = await testProvider(owner, "anthropic");
    expect(res).toEqual({ ok: true, models: 2 });
    const models = await listModels(owner, "anthropic");
    expect(models.find((m) => m.modelId === "claude-opus-5-5")).toMatchObject({ inputPricePerM: 4, outputPricePerM: 20 });
    // Key is sent as a header, never in the URL.
    const call = ai.calls.find((c) => c.host === "api.anthropic.com")!;
    expect(call.url).not.toContain("very-secret");
    // SDK 1.x sends the configured key as a bearer credential (and never picks up ambient credentials when apiKey is set).
    expect(call.headers.authorization ?? `Bearer ${call.headers["x-api-key"]}`).toBe("Bearer sk-ant-very-secret-ABCD");
  });

  it("filters non-text models from OpenAI/Gemini discovery and marks image models", async () => {
    await connect("openai");
    await connect("gemini");
    const models = await listModels(owner);
    expect(models.map((m) => `${m.providerKey}:${m.modelId}:${m.capabilities.join("+")}`).sort()).toEqual([
      "gemini:gemini-test-pro:text+analysis",
      "openai:gpt-5-pro:text+analysis",
      "openai:gpt-image-test:image",
      "openai:gpt-test-1:text+analysis",
      "openai:gpt-test-pro:text+analysis",
    ]);
  });

  it("marks a provider as errored when the key is rejected", async () => {
    await upsertProvider(owner, { providerKey: "anthropic", apiKey: "bad-key-000000" });
    ai.state.anthropicStatus = 401;
    const r = await testProvider(owner, "anthropic");
    expect(r.ok).toBe(false);
    const [p] = (await listProviders(owner)).filter((x) => x.providerKey === "anthropic");
    expect(p!.status).toBe("error");
  });

  it("requires integrations.manage", async () => {
    const mm = await addMember(db, owner, "mm@example.test", "marketing_manager", [{ companyId }]);
    await expect(upsertProvider(mm, { providerKey: "openai", apiKey: "sk-xxxxxxxxxxxx" })).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("AI tasks", () => {
  it("fails clearly when no provider is configured", async () => {
    await expect(enhancePrompt(owner, { companyId, prompt: "Caregiver support ads" })).rejects.toMatchObject({ code: "integration_not_configured" });
  });

  it("enhances prompts with Claude using effort, fallbacks and structured output; records usage and cost", async () => {
    await connect("anthropic", { isDefault: true });
    const out = await enhancePrompt(owner, { companyId, prompt: "Caregiver support ads", quality: "high" });
    expect(out.enhancedPrompt).toContain("Homecare Ohio");
    expect(out.provider).toBe("anthropic");
    const req = ai.calls.find((c) => c.path === "/v1/messages")!;
    expect(req.body).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { effort: "high", format: { type: "json_schema" } } });
    expect(req.body).not.toHaveProperty("temperature");
    expect(req.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(JSON.stringify(req.body)).toContain("Licensed in OH."); // grounded in brand profile
    const [usage] = await db.select().from(aiUsageRecords);
    expect(usage).toMatchObject({ providerKey: "anthropic", taskType: "prompt_enhance", inputTokens: 1000, outputTokens: 500, status: "success" });
    expect(usage!.costUsd).toBeCloseTo((1000 * 4 + 500 * 20) / 1e6);
  });

  it("surfaces Claude refusals without retrying as success", async () => {
    await connect("anthropic", { isDefault: true });
    ai.state.anthropicRefuse = true;
    await expect(enhancePrompt(owner, { companyId, prompt: "Caregiver support ads" })).rejects.toMatchObject({ code: "upstream_error", details: { kind: "refusal" } });
    const [usage] = await db.select().from(aiUsageRecords);
    expect(usage!.status).toBe("refused");
  });

  it("routes to the company's preferred provider and uses strict JSON schema on OpenAI", async () => {
    await connect("anthropic", { isDefault: true });
    await connect("openai", { defaultModels: { text: "gpt-test-1", analysis: "gpt-test-1", image: "gpt-image-test" } });
    await updateCompany(owner, companyId, { preferredAiProvider: "openai" });
    const out = await generateAdCopy(owner, { companyId, brief: "Lead gen for caregivers", variations: 2 });
    expect(out.provider).toBe("openai");
    expect(out.variations).toHaveLength(2);
    expect(out.variations[1]!.cta).toBe("APPLY_NOW");
    const req = ai.calls.find((c) => c.path === "/v1/chat/completions")!;
    expect(req.body!.response_format).toMatchObject({ type: "json_schema", json_schema: { strict: true, name: "ad_copy" } });
    expect(req.headers.authorization).toBe("Bearer openai-secret-key-1234");
  });

  it("uses the Responses API for OpenAI models not served on chat/completions (e.g. gpt-5-pro)", async () => {
    await connect("openai", { isDefault: true, defaultModels: { text: "gpt-5-pro" } });
    const out = await generateAdCopy(owner, { companyId, brief: "Lead gen for caregivers", variations: 2 });
    expect(out.variations).toHaveLength(2);
    expect(ai.calls.some((c) => c.path === "/v1/chat/completions")).toBe(false);
    const req = ai.calls.find((c) => c.path === "/v1/responses")!;
    expect(req.body).toMatchObject({ model: "gpt-5-pro", store: false, text: { format: { type: "json_schema", name: "ad_copy", strict: true } } });
    expect(typeof req.body!.instructions).toBe("string");
  });

  it("falls back to the Responses API when chat/completions rejects an unknown model", async () => {
    await connect("openai", { isDefault: true, defaultModels: { text: "gpt-test-pro" } });
    const out = await generateAdCopy(owner, { companyId, brief: "Lead gen for caregivers", variations: 2 });
    expect(out.variations).toHaveLength(2);
    expect(ai.calls.filter((c) => c.path === "/v1/chat/completions")).toHaveLength(1);
    expect(ai.calls.filter((c) => c.path === "/v1/responses")).toHaveLength(1);
  });

  it("analyzes creatives with Gemini and always attaches the advisory disclaimer", async () => {
    await connect("gemini", { isDefault: true, defaultModels: { text: "gemini-test-pro", analysis: "gemini-test-pro" } });
    const out = await analyzeCreative(owner, { companyId, headline: "Best care in Ohio", primaryText: "Call now" });
    expect(out.status).toBe("needs_review");
    expect(out.disclaimer).toMatch(/do not guarantee compliance/i);
    const req = ai.calls.find((c) => c.path.endsWith(":generateContent"))!;
    expect(req.headers["x-goog-api-key"]).toBe("gemini-secret-key-1234");
    expect(req.url).not.toContain("secret");
  });

  it("enforces monthly budget and per-minute caps", async () => {
    await connect("anthropic", { isDefault: true, limits: { monthlyBudgetUsd: 0.01, requestsPerMinute: null } });
    await enhancePrompt(owner, { companyId, prompt: "First request" }); // costs $0.014
    await expect(enhancePrompt(owner, { companyId, prompt: "Second request" })).rejects.toMatchObject({ code: "rate_limited" });
    await upsertProvider(owner, { providerKey: "anthropic", limits: { monthlyBudgetUsd: null, requestsPerMinute: 1 } });
    await expect(enhancePrompt(owner, { companyId, prompt: "Third request" })).rejects.toMatchObject({ code: "rate_limited" });
    const summary = await usageSummary(owner.organizationId);
    expect(summary[0]!.requests).toBe(1);
  });

  it("enforces company access and creatives.generate", async () => {
    await connect("anthropic", { isDefault: true });
    const other = await createCompany(owner, { name: "Homecare Texas" });
    const mm = await addMember(db, owner, "mm@example.test", "marketing_manager", [{ companyId }]);
    await expect(enhancePrompt(mm, { companyId: other.id, prompt: "Ads please" })).rejects.toMatchObject({ code: "not_found" });
    const viewer = await addMember(db, owner, "v@example.test", "viewer", [{ companyId }]);
    await expect(enhancePrompt(viewer, { companyId, prompt: "Ads please" })).rejects.toMatchObject({ code: "forbidden" });
    expect((await enhancePrompt(mm, { companyId, prompt: "Ads please" })).provider).toBe("anthropic");
  });
});

describe("background jobs", () => {
  it("runs an image job end-to-end and stores images behind access control", async () => {
    await connect("openai", { isDefault: true, defaultModels: { text: "gpt-test-1", image: "gpt-image-test" } });
    const job = await enqueueJob(owner, { jobType: "ai.image", input: { companyId, prompt: "Caregiver holding hands", count: 2 } });
    expect(job.status).toBe("queued");
    expect(await runWorkerOnce("test-worker")).toBe(1);
    const [done] = await listJobs(owner);
    expect(done!.status).toBe("completed");
    expect((done!.output as { images: unknown[] }).images).toHaveLength(2);
    const img = await getJobImage(owner, done!.id, 1);
    expect(img.data.subarray(0, 4).toString("hex")).toBe("89504e47");
    const req = ai.calls.find((c) => c.path === "/v1/images/generations")!;
    expect(req.body).toMatchObject({ model: "gpt-image-test", n: 2, size: "1024x1024" });
    const outsider = await addMember(db, owner, "out@example.test", "marketing_manager");
    await expect(getJobImage(outsider, done!.id, 0)).rejects.toMatchObject({ code: "not_found" });
  });

  it("retries transient failures with backoff, then fails; failed jobs can be retried", async () => {
    await connect("openai", { isDefault: true, defaultModels: { text: "gpt-test-1" } });
    ai.state.openaiStatus = 503;
    const job = await enqueueJob(owner, { jobType: "ai.ad_copy", input: { companyId, brief: "Lead gen copy" } });
    await runWorkerOnce("w");
    let [row] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.id, job.id));
    expect(row).toMatchObject({ status: "queued", attempts: 1 });
    expect(row!.runAfter.getTime()).toBeGreaterThan(Date.now());
    // Exhaust attempts.
    for (let i = 0; i < 2; i++) {
      await db.update(aiGenerationJobs).set({ runAfter: new Date(0) }).where(eq(aiGenerationJobs.id, job.id));
      await runWorkerOnce("w");
    }
    [row] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.id, job.id));
    expect(row).toMatchObject({ status: "failed", attempts: 3 });
    ai.state.openaiStatus = 200;
    await retryJob(owner, job.id);
    await runWorkerOnce("w");
    [row] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.id, job.id));
    expect(row!.status).toBe("completed");
  });

  it("does not retry non-retryable errors and supports cancel + idempotency", async () => {
    await connect("anthropic", { isDefault: true });
    const img = await enqueueJob(owner, { jobType: "ai.image", input: { companyId, prompt: "An image please" } });
    await runWorkerOnce("w");
    const [failed] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.id, img.id));
    expect(failed!.status).toBe("failed"); // no image provider configured → not retried
    expect(failed!.attempts).toBe(1);

    const a = await enqueueJob(owner, { jobType: "ai.ad_copy", input: { companyId, brief: "Lead gen copy" }, idempotencyKey: "req-1" });
    const b = await enqueueJob(owner, { jobType: "ai.ad_copy", input: { companyId, brief: "Lead gen copy" }, idempotencyKey: "req-1" });
    expect(b.id).toBe(a.id);
    expect((await cancelJob(owner, a.id)).status).toBe("cancelled");
    await expect(cancelJob(owner, a.id)).rejects.toMatchObject({ code: "conflict" });
  });

  it("re-checks the creator's current access when the job runs", async () => {
    await connect("anthropic", { isDefault: true });
    const mm = await addMember(db, owner, "mm2@example.test", "marketing_manager", [{ companyId }]);
    const job = await enqueueJob(mm, { jobType: "ai.ad_copy", input: { companyId, brief: "Lead gen copy" } });
    await updateMember(owner, mm.userId, { status: "deactivated" });
    await runWorkerOnce("w");
    const [row] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.id, job.id));
    expect(row).toMatchObject({ status: "failed" });
    expect(row!.error).toMatch(/no longer active/);
  });

  it("viewers cannot enqueue jobs", async () => {
    const viewer = await addMember(db, owner, "vv@example.test", "viewer", [{ companyId }]);
    await expect(enqueueJob(viewer, { jobType: "ai.ad_copy", input: { companyId, brief: "Lead gen copy" } })).rejects.toMatchObject({ code: "forbidden" });
  });
});
