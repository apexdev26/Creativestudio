import "server-only";
import { AiProviderError, aiFetch, kindFromStatus, type AiAdapter, type ImageRequest, type ImageResult, type ModelInfo } from "./types";

/**
 * Leonardo.Ai adapter (image generation only) over the official REST API:
 * - create:  POST https://cloud.leonardo.ai/api/rest/v2/generations  { model, parameters{prompt,width,height,quantity}, public:false }
 *            → { generationId, apiCreditCost }
 * - poll:    GET  https://cloud.leonardo.ai/api/rest/v1/generations/{id}
 *            → { generations_by_pk: { status: PENDING|COMPLETE|FAILED, generated_images: [{ url, nsfw }] } }
 * - test:    GET  https://cloud.leonardo.ai/api/rest/v2/models (validates the key)
 * Docs: https://docs.leonardo.ai (checked December 2026). Leonardo API access is billed separately from the
 * web-app subscription (API credits). Text/analysis tasks are not offered by Leonardo.
 */
const BASE = "https://cloud.leonardo.ai/api/rest";
const POLL_MS = 3000;
const MAX_WAIT_MS = 180_000;

/**
 * Image models documented for POST /v2/generations (model slugs). Discovery via /v2/models returns a
 * different id format, so the generation slugs are listed here; admins can add any other documented slug
 * under AI Integrations → Add model.
 */
export const LEONARDO_IMAGE_MODELS: { id: string; name: string }[] = [
  { id: "nano-banana-2", name: "Nano Banana 2" },
  { id: "gpt-image-2", name: "GPT Image 2" },
  { id: "flux-pro-2.0", name: "FLUX.2 Pro" },
  { id: "ideogram-v3.0", name: "Ideogram 3.0" },
  { id: "lucid-origin", name: "Lucid Origin" },
  { id: "lucid-realism", name: "Lucid Realism" },
  { id: "phoenix-v1.0", name: "Phoenix 1.0" },
  { id: "seedream-4.5", name: "Seedream 4.5" },
  { id: "microsoft/mai-image-2.7", name: "MAI Image 2.7" },
  { id: "recraft-v4", name: "Recraft V4" },
];

/**
 * Width/height pairs accepted across Leonardo's current image models (multiples of 16; also valid
 * aspect-ratio pairs for the Nano Banana family, which silently falls back to 1:1 for other pairs).
 * The platform then renders exact ad sizes from this base image.
 */
const DIMENSIONS: Record<ImageRequest["size"], { width: number; height: number }> = {
  "1024x1024": { width: 1024, height: 1024 },
  "1024x1536": { width: 848, height: 1264 }, // 2:3 portrait
  "1536x1024": { width: 1264, height: 848 }, // 3:2 landscape
};

/** Only download generated images from Leonardo's own HTTPS hosts (no server-side fetch of arbitrary URLs). */
export function isLeonardoAssetUrl(raw: string) {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && (u.hostname === "leonardo.ai" || u.hostname.endsWith(".leonardo.ai"));
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class LeonardoAdapter implements AiAdapter {
  readonly key = "leonardo" as const;
  constructor(
    private readonly apiKey: string,
    /** Test hook: poll interval. */
    private readonly pollMs = POLL_MS,
  ) {}

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await aiFetch()(`${BASE}${path}`, {
        method,
        headers: { accept: "application/json", authorization: `Bearer ${this.apiKey}`, ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new AiProviderError("leonardo", "network", "Could not reach Leonardo.Ai.");
    }
    const data = (await res.json().catch(() => null)) as { error?: string | { message?: string }; message?: string } | null;
    if (!res.ok) {
      const raw = typeof data?.error === "string" ? data.error : (data?.error?.message ?? data?.message ?? `HTTP ${res.status}`);
      const kind = kindFromStatus(res.status);
      const msg =
        kind === "auth"
          ? "Leonardo.Ai rejected the API key. Create one under API Access in the Leonardo app (API credits are separate from the web subscription)."
          : res.status === 402 || /credit|balance|insufficient/i.test(raw)
            ? "Leonardo.Ai: not enough API credits. Add credits under API Access in the Leonardo app."
            : `Leonardo.Ai error: ${String(raw).slice(0, 300)}`;
      throw new AiProviderError("leonardo", res.status === 402 ? "bad_request" : kind, msg, res.status);
    }
    return data as T;
  }

  /** Validates the key against the official models endpoint, then offers the documented image model slugs. */
  async listModels(): Promise<ModelInfo[]> {
    await this.request<{ productionApiAvailableModels?: unknown[] }>("GET", "/v2/models");
    return LEONARDO_IMAGE_MODELS.map((m) => ({ id: m.id, displayName: m.name, capabilities: ["image"] }));
  }

  async generateText(): Promise<never> {
    throw new AiProviderError("leonardo", "unsupported", "Leonardo.Ai only generates images. Use another provider for copy and analysis.");
  }

  async generateJson(): Promise<never> {
    throw new AiProviderError("leonardo", "unsupported", "Leonardo.Ai only generates images. Use another provider for copy and analysis.");
  }

  async generateImage(req: ImageRequest): Promise<ImageResult> {
    const dims = DIMENSIONS[req.size] ?? DIMENSIONS["1024x1024"];
    const created = await this.request<{ generationId?: string; generate?: { generationId?: string } }>("POST", "/v2/generations", {
      model: req.model,
      parameters: { prompt: req.prompt.slice(0, 9000), width: dims.width, height: dims.height, quantity: Math.min(Math.max(req.count, 1), 8), prompt_enhance: "OFF" },
      public: false,
    });
    const id = created.generationId ?? created.generate?.generationId;
    if (!id) throw new AiProviderError("leonardo", "server", "Leonardo.Ai did not return a generation id.");

    const deadline = Date.now() + MAX_WAIT_MS;
    let images: { url?: string | null; nsfw?: boolean }[] = [];
    for (;;) {
      await sleep(this.pollMs);
      const g = await this.request<{ generations_by_pk?: { status?: string; generated_images?: { url?: string | null; nsfw?: boolean }[] } | null }>("GET", `/v1/generations/${encodeURIComponent(id)}`);
      const status = g.generations_by_pk?.status;
      if (status === "COMPLETE") {
        images = g.generations_by_pk?.generated_images ?? [];
        break;
      }
      if (status === "FAILED") throw new AiProviderError("leonardo", "server", "Leonardo.Ai reported that the generation failed.");
      if (Date.now() > deadline) throw new AiProviderError("leonardo", "server", "Leonardo.Ai is taking too long; the job will be retried.");
    }

    const out: ImageResult["images"] = [];
    for (const img of images) {
      if (!img.url || img.nsfw || !isLeonardoAssetUrl(img.url)) continue;
      let res: Response;
      try {
        res = await aiFetch()(img.url, { signal: AbortSignal.timeout(60_000) });
      } catch {
        throw new AiProviderError("leonardo", "network", "Could not download the generated image from Leonardo.Ai.");
      }
      if (!res.ok) throw new AiProviderError("leonardo", "server", `Downloading the generated image failed (HTTP ${res.status}).`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 40 * 1024 * 1024) throw new AiProviderError("leonardo", "server", "Generated image is unexpectedly large.");
      out.push({ base64: buf.toString("base64"), mediaType: res.headers.get("content-type")?.split(";")[0] || "image/png" });
    }
    if (!out.length) throw new AiProviderError("leonardo", images.some((i) => i.nsfw) ? "refusal" : "server", images.some((i) => i.nsfw) ? "Leonardo.Ai withheld the image(s) as unsafe content." : "Leonardo.Ai returned no images.");
    return { model: req.model, images: out, usage: { inputTokens: 0, outputTokens: 0 } };
  }
}
