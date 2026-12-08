import "server-only";
import { AiProviderError, aiFetch, kindFromStatus, type AiAdapter, type ImageEditRequest, type ImageRequest, type ImageResult, type JsonRequest, type ModelInfo, type TextRequest, type TextResult } from "./types";

/**
 * OpenAI adapter over the REST API (no SDK dependency):
 * - text/JSON: POST /v1/chat/completions (JSON via response_format json_schema, strict);
 *              POST /v1/responses for models only served there (e.g. gpt-5-pro), same strict JSON schema
 * - images:    POST /v1/images/generations (base64 output)
 * - models:    GET  /v1/models
 * Model ids are discovered from the account, not hardcoded.
 */
const BASE = "https://api.openai.com/v1";

const NON_TEXT = /(embedding|whisper|tts|audio|realtime|transcribe|moderation|search|image|dall-e|davinci|babbage|computer-use|codex)/i;
/** Models served only on the Responses API (chat/completions rejects them). Others fall back on OpenAI's error. */
const RESPONSES_ONLY = /(^o\d+-pro|^gpt-[\d.]+-pro|deep-research)/i;

export class OpenAIAdapter implements AiAdapter {
  readonly key = "openai" as const;
  constructor(private readonly apiKey: string) {}

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let res: Response;
    const isForm = body instanceof FormData;
    try {
      res = await aiFetch()(`${BASE}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.apiKey}`, ...(body && !isForm ? { "Content-Type": "application/json" } : {}) },
        body: isForm ? body : body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(180_000),
      });
    } catch {
      throw new AiProviderError("openai", "network", "Could not reach OpenAI.");
    }
    const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!res.ok) {
      const msg = data?.error?.message ?? `HTTP ${res.status}`;
      const kind = kindFromStatus(res.status);
      throw new AiProviderError("openai", kind, kind === "auth" ? "OpenAI rejected the API key or it lacks access." : `OpenAI error: ${msg}`, res.status);
    }
    return data as T;
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await this.request<{ data: { id: string }[] }>("GET", "/models");
    return res.data
      .map((m): ModelInfo | null => {
        if (/^(gpt-image|dall-e)/i.test(m.id)) return { id: m.id, displayName: m.id, capabilities: ["image"] };
        if (/^(gpt|o\d|chatgpt)/i.test(m.id) && !NON_TEXT.test(m.id)) return { id: m.id, displayName: m.id, capabilities: ["text", "analysis"] };
        return null;
      })
      .filter((m): m is ModelInfo => m !== null)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  private async chat(req: TextRequest, responseFormat?: Record<string, unknown>): Promise<TextResult> {
    const userContent = req.images?.length
      ? [{ type: "text", text: req.prompt }, ...req.images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.base64}` } }))]
      : req.prompt;
    const res = await this.request<{
      model: string;
      choices: { message: { content: string | null; refusal?: string | null }; finish_reason: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    }>("POST", "/chat/completions", {
      model: req.model,
      messages: [...(req.system ? [{ role: "system", content: req.system }] : []), { role: "user", content: userContent }],
      max_completion_tokens: req.maxTokens ?? 16000,
      ...(responseFormat ? { response_format: responseFormat } : {}),
    });
    const choice = res.choices[0];
    if (!choice) throw new AiProviderError("openai", "server", "OpenAI returned no choices.");
    if (choice.message.refusal) throw new AiProviderError("openai", "refusal", "The OpenAI model declined this request.", 200, choice.message.refusal.slice(0, 300));
    if (choice.finish_reason === "content_filter") throw new AiProviderError("openai", "refusal", "OpenAI content filter blocked the response.");
    if (choice.finish_reason === "length") throw new AiProviderError("openai", "bad_request", "The response hit the max token limit before finishing.");
    return { text: choice.message.content ?? "", model: res.model, usage: { inputTokens: res.usage?.prompt_tokens ?? 0, outputTokens: res.usage?.completion_tokens ?? 0 } };
  }

  /**
   * POST /v1/responses — required by models that are not served on chat/completions (e.g. the *-pro
   * reasoning models). Same inputs/outputs as `chat`, mapped to the Responses API shapes.
   */
  private async responses(req: TextRequest, json?: { name: string; schema: Record<string, unknown> }): Promise<TextResult> {
    const content = [
      { type: "input_text", text: req.prompt },
      ...(req.images ?? []).map((i) => ({ type: "input_image", image_url: `data:${i.mediaType};base64,${i.base64}` })),
    ];
    const res = await this.request<{
      model: string;
      status?: string;
      incomplete_details?: { reason?: string } | null;
      output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
      usage?: { input_tokens?: number; output_tokens?: number };
    }>("POST", "/responses", {
      model: req.model,
      ...(req.system ? { instructions: req.system } : {}),
      input: [{ role: "user", content }],
      max_output_tokens: req.maxTokens ?? 16000,
      store: false,
      ...(json ? { text: { format: { type: "json_schema", name: json.name, schema: json.schema, strict: true } } } : {}),
    });
    const parts = (res.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
    const refusal = parts.find((p) => p.type === "refusal")?.refusal;
    if (refusal) throw new AiProviderError("openai", "refusal", "The OpenAI model declined this request.", 200, refusal.slice(0, 300));
    if (res.status === "incomplete") {
      if (res.incomplete_details?.reason === "content_filter") throw new AiProviderError("openai", "refusal", "OpenAI content filter blocked the response.");
      throw new AiProviderError("openai", "bad_request", "The response hit the max token limit before finishing.");
    }
    const text = parts.filter((p) => p.type === "output_text").map((p) => p.text ?? "").join("");
    if (!text) throw new AiProviderError("openai", "server", "OpenAI returned no text output.");
    return { text, model: res.model, usage: { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 } };
  }

  /** Use chat/completions where it works; Responses-only models go straight there (or after OpenAI says so). */
  private async complete(req: TextRequest, json?: { name: string; schema: Record<string, unknown> }): Promise<TextResult> {
    if (RESPONSES_ONLY.test(req.model)) return this.responses(req, json);
    try {
      return await this.chat(req, json ? { type: "json_schema", json_schema: { name: json.name, schema: json.schema, strict: true } } : undefined);
    } catch (e) {
      if (e instanceof AiProviderError && /only supported in v1\/responses/i.test(e.message)) return this.responses(req, json);
      throw e;
    }
  }

  generateText(req: TextRequest) {
    return this.complete(req);
  }

  generateJson(req: JsonRequest) {
    return this.complete(req, { name: req.schemaName, schema: req.schema });
  }

  async generateImage(req: ImageRequest): Promise<ImageResult> {
    const isDalle = /^dall-e/i.test(req.model);
    const res = await this.request<{ data: { b64_json?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } }>("POST", "/images/generations", {
      model: req.model,
      prompt: req.prompt,
      size: req.size,
      n: req.count,
      ...(isDalle ? { response_format: "b64_json" } : {}),
      ...(!isDalle && req.quality ? { quality: req.quality } : {}),
    });
    const images = res.data.filter((d) => d.b64_json).map((d) => ({ base64: d.b64_json!, mediaType: "image/png" }));
    if (!images.length) throw new AiProviderError("openai", "server", "OpenAI returned no image data.");
    return { model: req.model, images, usage: { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 } };
  }

  /** POST /v1/images/edits (multipart) — used for redesigns of an existing image. */
  async editImage(req: ImageEditRequest): Promise<ImageResult> {
    const form = new FormData();
    form.append("model", req.model);
    form.append("prompt", req.prompt);
    form.append("size", req.size);
    form.append("n", "1");
    if (req.quality && !/^dall-e/i.test(req.model)) form.append("quality", req.quality);
    const ext = req.image.mediaType === "image/png" ? "png" : req.image.mediaType === "image/webp" ? "webp" : "jpg";
    form.append("image", new Blob([new Uint8Array(Buffer.from(req.image.base64, "base64"))], { type: req.image.mediaType }), `source.${ext}`);
    const res = await this.request<{ data: { b64_json?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } }>("POST", "/images/edits", form);
    const images = res.data.filter((d) => d.b64_json).map((d) => ({ base64: d.b64_json!, mediaType: "image/png" }));
    if (!images.length) throw new AiProviderError("openai", "server", "OpenAI returned no image data.");
    return { model: req.model, images, usage: { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 } };
  }
}
