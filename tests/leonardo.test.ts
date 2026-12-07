import { afterEach, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { bootstrapOrg, freshDb } from "./helpers";
import type { AuthContext } from "@/server/auth/context";
import { setAiFetch } from "@/server/modules/ai/providers/types";
import { LeonardoAdapter, isLeonardoAssetUrl } from "@/server/modules/ai/providers/leonardo";
import { listModels, listProviders, testProvider, upsertProvider } from "@/server/modules/ai/config";
import { runAi } from "@/server/modules/ai/runtime";

/** Fake Leonardo REST API: create (v2) → poll (v1) → CDN download. Never calls the real service. */
function fakeLeonardo(opts: { status?: number; error?: string; finalStatus?: "COMPLETE" | "FAILED"; imageUrl?: string; nsfw?: boolean; pendingPolls?: number } = {}) {
  const calls: { method: string; url: string; body?: Record<string, unknown>; auth?: string | null }[] = [];
  let polls = 0;
  let png: Buffer | null = null;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers);
    calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: headers.get("authorization") });
    if (opts.status && url.includes("/api/rest/")) return json({ error: opts.error ?? "nope" }, opts.status);
    if (url === "https://cloud.leonardo.ai/api/rest/v2/models") return json({ productionApiAvailableModels: [{ id: "NANO_BANANA_2", name: "Nano Banana 2", parameters: {} }] });
    if (url === "https://cloud.leonardo.ai/api/rest/v2/generations" && method === "POST") return json({ generationId: "11111111-2222-4333-8444-555555555555", apiCreditCost: 12 });
    if (url.startsWith("https://cloud.leonardo.ai/api/rest/v1/generations/")) {
      polls++;
      if (polls <= (opts.pendingPolls ?? 1)) return json({ generations_by_pk: { status: "PENDING", generated_images: [] } });
      return json({ generations_by_pk: { status: opts.finalStatus ?? "COMPLETE", generated_images: [{ url: opts.imageUrl ?? "https://cdn.leonardo.ai/users/x/generations/y/img_0.png", nsfw: !!opts.nsfw }] } });
    }
    if (url.startsWith("https://cdn.leonardo.ai/")) {
      png ??= await sharp({ create: { width: 64, height: 96, channels: 3, background: "#ff8800" } }).png().toBuffer();
      return new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } });
    }
    return new Response("unexpected", { status: 599 });
  };
  return { fetchImpl, calls };
}

afterEach(() => setAiFetch(undefined));

describe("Leonardo.Ai adapter", () => {
  it("creates a v2 generation, polls v1 until COMPLETE and returns the downloaded image", async () => {
    const fake = fakeLeonardo({ pendingPolls: 2 });
    setAiFetch(fake.fetchImpl as never);
    const res = await new LeonardoAdapter("leo-secret-key-1234", 1).generateImage({ model: "nano-banana-2", prompt: "A caregiver smiling", size: "1024x1536", count: 2 });
    expect(res.images).toHaveLength(1);
    expect((await sharp(Buffer.from(res.images[0]!.base64, "base64")).metadata()).format).toBe("png");
    const create = fake.calls.find((c) => c.method === "POST")!;
    expect(create.auth).toBe("Bearer leo-secret-key-1234");
    expect(create.body).toEqual({ model: "nano-banana-2", parameters: { prompt: "A caregiver smiling", width: 848, height: 1264, quantity: 2, prompt_enhance: "OFF" }, public: false });
    expect(fake.calls.filter((c) => c.url.includes("/v1/generations/")).length).toBe(3);
  });

  it("maps errors to clear messages and never downloads from other hosts", async () => {
    setAiFetch(fakeLeonardo({ status: 401 }).fetchImpl as never);
    await expect(new LeonardoAdapter("k", 1).listModels()).rejects.toMatchObject({ kind: "auth", message: expect.stringMatching(/API Access/) });
    setAiFetch(fakeLeonardo({ status: 402, error: "Insufficient API credits" }).fetchImpl as never);
    await expect(new LeonardoAdapter("k", 1).generateImage({ model: "m", prompt: "p", size: "1024x1024", count: 1 })).rejects.toMatchObject({ message: expect.stringMatching(/not enough API credits/) });
    setAiFetch(fakeLeonardo({ finalStatus: "FAILED" }).fetchImpl as never);
    await expect(new LeonardoAdapter("k", 1).generateImage({ model: "m", prompt: "p", size: "1024x1024", count: 1 })).rejects.toMatchObject({ kind: "server" });
    const evil = fakeLeonardo({ imageUrl: "http://169.254.169.254/latest/meta-data" });
    setAiFetch(evil.fetchImpl as never);
    await expect(new LeonardoAdapter("k", 1).generateImage({ model: "m", prompt: "p", size: "1024x1024", count: 1 })).rejects.toMatchObject({ message: "Leonardo.Ai returned no images." });
    expect(evil.calls.some((c) => c.url.includes("169.254"))).toBe(false);
    setAiFetch(fakeLeonardo({ nsfw: true }).fetchImpl as never);
    await expect(new LeonardoAdapter("k", 1).generateImage({ model: "m", prompt: "p", size: "1024x1024", count: 1 })).rejects.toMatchObject({ kind: "refusal" });
    await expect(new LeonardoAdapter("k").generateText()).rejects.toMatchObject({ kind: "unsupported" });
    expect(isLeonardoAssetUrl("https://cdn.leonardo.ai/a.png")).toBe(true);
    expect(isLeonardoAssetUrl("https://leonardo.ai.evil.com/a.png")).toBe(false);
    expect(isLeonardoAssetUrl("http://cdn.leonardo.ai/a.png")).toBe(false);
  });
});

describe("Leonardo.Ai as a provider", () => {
  let owner: AuthContext;
  beforeEach(async () => {
    await freshDb();
    ({ owner } = await bootstrapOrg());
  });

  it("connects with an encrypted key, lists image models, and generates images through the runtime", async () => {
    const fake = fakeLeonardo();
    setAiFetch(fake.fetchImpl as never);
    const dto = await upsertProvider(owner, { providerKey: "leonardo", apiKey: "leo-secret-key-ABCD" });
    expect(dto.keyHint).toBe("••••ABCD");
    expect((await listProviders(owner)).find((p) => p.providerKey === "leonardo")).toMatchObject({ configured: true });
    expect(await testProvider(owner, "leonardo")).toMatchObject({ ok: true });
    const models = await listModels(owner, "leonardo");
    expect(models.map((m) => m.modelId)).toContain("nano-banana-2");
    expect(models.every((m) => m.capabilities.includes("image") && !m.capabilities.includes("text"))).toBe(true);

    await upsertProvider(owner, { providerKey: "leonardo", defaultModels: { image: "nano-banana-2" }, isDefault: true });
    const res = await runAi(owner.organizationId, "image", "test.image", {}, (adapter, model) => adapter.generateImage!({ model, prompt: "Home care ad", size: "1024x1024", count: 1 }), (r) => r.images.length);
    expect(res.providerKey).toBe("leonardo");
    expect(res.images).toHaveLength(1);
    // Text tasks are never routed to Leonardo, even when it is the default provider.
    await expect(runAi(owner.organizationId, "text", "test.text", {}, (a, model) => a.generateText({ model, prompt: "hi" }))).rejects.toMatchObject({ code: "integration_not_configured" });
  }, 30_000);
});
