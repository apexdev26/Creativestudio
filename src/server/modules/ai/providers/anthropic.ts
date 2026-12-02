import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { AiProviderError, aiFetch, type AiAdapter, type JsonRequest, type ModelInfo, type TextRequest, type TextResult } from "./types";

/**
 * Anthropic adapter using the official SDK.
 * - Effort (`output_config.effort`) is sent only to models that support it; temperature/top_p are never sent.
 * - Models that support Anthropic's server-side refusal fallback get `fallbacks: "default"` so a safety
 *   decline is retried on Anthropic's recommended fallback model inside the same call.
 * - `stop_reason: "refusal"` is surfaced as an AiProviderError(kind "refusal") before reading content.
 */

const SUPPORTS_EFFORT = /^claude-(opus|sonnet|haiku|fable|mythos)-5|^claude-opus-4-[5-8]|^claude-sonnet-4-6/;
// Server-side fallbacks: Opus 5 / 5.5, Fable 5.x, Sonnet 5.5 (not Haiku 5.5 or older models).
const SUPPORTS_FALLBACK = /^claude-(opus-5|fable-5|sonnet-5-5)/;

export class AnthropicAdapter implements AiAdapter {
  readonly key = "anthropic" as const;
  private client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey, fetch: aiFetch() as typeof fetch, maxRetries: 2, timeout: 120_000 });
  }

  private wrap(e: unknown): never {
    if (e instanceof AiProviderError) throw e;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      throw new AiProviderError("anthropic", "auth", "Anthropic rejected the API key or it lacks access.", e.status);
    }
    if (e instanceof Anthropic.RateLimitError) throw new AiProviderError("anthropic", "rate_limit", "Anthropic rate limit reached.", 429);
    if (e instanceof Anthropic.BadRequestError || e instanceof Anthropic.NotFoundError) {
      throw new AiProviderError("anthropic", "bad_request", `Anthropic rejected the request: ${e.message}`, e.status);
    }
    if (e instanceof Anthropic.APIConnectionError) throw new AiProviderError("anthropic", "network", "Could not reach Anthropic.");
    if (e instanceof Anthropic.APIError) throw new AiProviderError("anthropic", "server", `Anthropic error: ${e.message}`, e.status);
    throw e;
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const out: ModelInfo[] = [];
      for await (const m of this.client.models.list()) {
        out.push({ id: m.id, displayName: m.display_name ?? m.id, capabilities: ["text", "analysis"] });
      }
      return out;
    } catch (e) {
      return this.wrap(e);
    }
  }

  private async call(req: TextRequest, format?: Record<string, unknown>): Promise<TextResult> {
    const content: Anthropic.ContentBlockParam[] = [
      ...(req.images ?? []).map(
        (img): Anthropic.ImageBlockParam => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.base64 } }),
      ),
      { type: "text", text: req.prompt },
    ];
    const outputConfig: Record<string, unknown> = {};
    if (SUPPORTS_EFFORT.test(req.model)) outputConfig.effort = req.quality ?? "medium";
    if (format) outputConfig.format = format;
    const base = {
      model: req.model,
      max_tokens: req.maxTokens ?? 16000,
      ...(req.system ? { system: req.system } : {}),
      messages: [{ role: "user" as const, content }],
      ...(Object.keys(outputConfig).length ? { output_config: outputConfig } : {}),
    };
    try {
      const res = SUPPORTS_FALLBACK.test(req.model)
        ? await this.client.beta.messages.create({
            ...(base as Anthropic.Beta.MessageCreateParamsNonStreaming),
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          } as Anthropic.Beta.MessageCreateParamsNonStreaming)
        : await this.client.messages.create(base as Anthropic.MessageCreateParamsNonStreaming);
      if (res.stop_reason === "refusal") {
        const details = (res as { stop_details?: { category?: string | null; explanation?: string | null } | null }).stop_details;
        throw new AiProviderError("anthropic", "refusal", "Claude declined this request.", 200, details?.category ?? undefined);
      }
      const text = (res.content as { type: string; text?: string }[])
        .filter((b) => b.type === "text")
        .map((b) => b.text ?? "")
        .join("");
      if (res.stop_reason === "max_tokens") throw new AiProviderError("anthropic", "bad_request", "The response hit the max token limit before finishing.");
      const u = res.usage as { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null };
      return {
        text,
        model: res.model,
        usage: { inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), outputTokens: u.output_tokens },
      };
    } catch (e) {
      return this.wrap(e);
    }
  }

  generateText(req: TextRequest) {
    return this.call(req);
  }

  generateJson(req: JsonRequest) {
    return this.call(req, { type: "json_schema", schema: req.schema });
  }
}

/** Published first-party prices (USD per 1M tokens) as of 2026-11-03 — prefilled for estimates, editable by admins. */
export const ANTHROPIC_PRICES: Record<string, [number, number]> = {
  "claude-fable-5-2": [8, 40],
  "claude-fable-5-1": [10, 50],
  "claude-fable-5": [10, 50],
  "claude-opus-5-5": [4, 20],
  "claude-opus-5": [5, 25],
  "claude-opus-4-8": [5, 25],
  "claude-opus-4-7": [5, 25],
  "claude-opus-4-6": [5, 25],
  "claude-sonnet-5-5": [2, 10],
  "claude-sonnet-5": [2, 10],
  "claude-sonnet-4-6": [3, 15],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-haiku-4-5": [1, 5],
};

export const ANTHROPIC_SUGGESTED_DEFAULT = "claude-opus-5-5";
