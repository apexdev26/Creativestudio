import "server-only";
import { AiProviderError, aiFetch, kindFromStatus, type AiAdapter, type ImageEditRequest, type ImageRequest, type ImageResult, type JsonRequest, type ModelInfo, type TextRequest, type TextResult } from "./types";

/**
 * Google Gemini adapter over the Generative Language REST API (no SDK dependency).
 * - text/JSON/vision: POST /v1beta/models/{model}:generateContent (JSON via responseMimeType + validation)
 * - images: generateContent with responseModalities ["TEXT","IMAGE"] on image-capable Gemini models
 * - models: GET /v1beta/models
 * API key sent in the x-goog-api-key header (never in the URL).
 */
const BASE = "https://generativelanguage.googleapis.com/v1beta";

interface GenerateResponse {
  candidates?: { content?: { parts?: { text?: string; inlineData?: { mimeType: string; data: string } }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  modelVersion?: string;
}

export class GeminiAdapter implements AiAdapter {
  readonly key = "gemini" as const;
  constructor(private readonly apiKey: string) {}

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await aiFetch()(`${BASE}${path}`, {
        method,
        headers: { "x-goog-api-key": this.apiKey, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(180_000),
      });
    } catch {
      throw new AiProviderError("gemini", "network", "Could not reach Google Gemini.");
    }
    const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!res.ok) {
      const kind = res.status === 400 && /API key/i.test(data?.error?.message ?? "") ? "auth" : kindFromStatus(res.status);
      throw new AiProviderError("gemini", kind, kind === "auth" ? "Gemini rejected the API key or it lacks access." : `Gemini error: ${data?.error?.message ?? `HTTP ${res.status}`}`, res.status);
    }
    return data as T;
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await this.request<{ models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] }>("GET", "/models?pageSize=1000");
    return (res.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes("generateContent") && !/(embedding|aqa|tts|audio)/i.test(m.name))
      .map((m) => {
        const id = m.name.replace(/^models\//, "");
        return { id, displayName: m.displayName ?? id, capabilities: /image/i.test(id) ? (["image"] as const) : (["text", "analysis"] as const) };
      })
      .map((m) => ({ ...m, capabilities: [...m.capabilities] }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  private modelPath(model: string) {
    if (!/^[A-Za-z0-9._-]+$/.test(model)) throw new AiProviderError("gemini", "bad_request", "Invalid model id");
    return `/models/${model}:generateContent`;
  }

  private check(res: GenerateResponse) {
    if (res.promptFeedback?.blockReason) throw new AiProviderError("gemini", "refusal", "Gemini blocked the prompt.", 200, res.promptFeedback.blockReason);
    const c = res.candidates?.[0];
    if (!c) throw new AiProviderError("gemini", "server", "Gemini returned no candidates.");
    if (c.finishReason && ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(c.finishReason)) {
      throw new AiProviderError("gemini", "refusal", "Gemini declined to generate this content.", 200, c.finishReason);
    }
    if (c.finishReason === "MAX_TOKENS") throw new AiProviderError("gemini", "bad_request", "The response hit the max token limit before finishing.");
    return c;
  }

  private async generate(req: TextRequest, json: boolean): Promise<TextResult> {
    const parts = [...(req.images ?? []).map((i) => ({ inlineData: { mimeType: i.mediaType, data: i.base64 } })), { text: req.prompt }];
    const res = await this.request<GenerateResponse>("POST", this.modelPath(req.model), {
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      contents: [{ role: "user", parts }],
      generationConfig: { maxOutputTokens: req.maxTokens ?? 16000, ...(json ? { responseMimeType: "application/json" } : {}) },
    });
    const c = this.check(res);
    const text = (c.content?.parts ?? []).map((p) => p.text ?? "").join("");
    return { text, model: res.modelVersion ?? req.model, usage: { inputTokens: res.usageMetadata?.promptTokenCount ?? 0, outputTokens: res.usageMetadata?.candidatesTokenCount ?? 0 } };
  }

  generateText(req: TextRequest) {
    return this.generate(req, false);
  }

  generateJson(req: JsonRequest) {
    // Schema is also stated in the prompt; the caller validates the result.
    return this.generate({ ...req, prompt: `${req.prompt}\n\nRespond with JSON only, matching this JSON Schema:\n${JSON.stringify(req.schema)}` }, true);
  }

  async generateImage(req: ImageRequest): Promise<ImageResult> {
    const images: { base64: string; mediaType: string }[] = [];
    let inputTokens = 0;
    let outputTokens = 0;
    const aspect = req.size === "1024x1536" ? "Portrait 2:3 aspect ratio. " : req.size === "1536x1024" ? "Landscape 3:2 aspect ratio. " : "Square 1:1 aspect ratio. ";
    for (let i = 0; i < req.count; i++) {
      const res = await this.request<GenerateResponse>("POST", this.modelPath(req.model), {
        contents: [{ role: "user", parts: [{ text: `${aspect}${req.prompt}` }] }],
        generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
      });
      const c = this.check(res);
      for (const p of c.content?.parts ?? []) if (p.inlineData) images.push({ base64: p.inlineData.data, mediaType: p.inlineData.mimeType });
      inputTokens += res.usageMetadata?.promptTokenCount ?? 0;
      outputTokens += res.usageMetadata?.candidatesTokenCount ?? 0;
    }
    if (!images.length) throw new AiProviderError("gemini", "server", "Gemini returned no image. The selected model may not support image output.");
    return { model: req.model, images, usage: { inputTokens, outputTokens } };
  }

  /** Image-to-image: the source image is sent as inline data alongside the instructions. */
  async editImage(req: ImageEditRequest): Promise<ImageResult> {
    const aspect = req.size === "1024x1536" ? "Portrait 2:3 aspect ratio. " : req.size === "1536x1024" ? "Landscape 3:2 aspect ratio. " : "Square 1:1 aspect ratio. ";
    const res = await this.request<GenerateResponse>("POST", this.modelPath(req.model), {
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: req.image.mediaType, data: req.image.base64 } }, { text: `${aspect}${req.prompt}` }] }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
    });
    const c = this.check(res);
    const images = (c.content?.parts ?? []).filter((p) => p.inlineData).map((p) => ({ base64: p.inlineData!.data, mediaType: p.inlineData!.mimeType }));
    if (!images.length) throw new AiProviderError("gemini", "server", "Gemini returned no image. The selected model may not support image editing.");
    return { model: req.model, images, usage: { inputTokens: res.usageMetadata?.promptTokenCount ?? 0, outputTokens: res.usageMetadata?.candidatesTokenCount ?? 0 } };
  }
}
