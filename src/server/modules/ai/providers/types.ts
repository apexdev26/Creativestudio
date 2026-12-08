import type { AiProviderKey, AiTask } from "@/server/db/schema";

export type Quality = "low" | "medium" | "high";

export interface TextRequest {
  model: string;
  system?: string;
  prompt: string;
  maxTokens?: number;
  /** Maps to provider-specific effort/quality knobs where supported. */
  quality?: Quality;
  /** Optional images for analysis (vision). */
  images?: { mediaType: "image/png" | "image/jpeg" | "image/webp"; base64: string }[];
}

export interface JsonRequest extends TextRequest {
  /** JSON Schema (draft 2020-12 subset): objects must set additionalProperties:false and list every property in required. */
  schema: Record<string, unknown>;
  schemaName: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface TextResult {
  text: string;
  model: string;
  usage: Usage;
}

export interface ImageRequest {
  model: string;
  prompt: string;
  size: "1024x1024" | "1024x1536" | "1536x1024";
  count: number;
  /** Rendering quality where the provider supports it (OpenAI gpt-image: low | medium | high). */
  quality?: Quality;
}

/** Generate a new image guided by a source image (redesigns / variations of an existing creative). */
export interface ImageEditRequest {
  model: string;
  prompt: string;
  size: ImageRequest["size"];
  quality?: Quality;
  image: { base64: string; mediaType: "image/png" | "image/jpeg" | "image/webp" };
}

export interface ImageResult {
  model: string;
  images: { base64: string; mediaType: string }[];
  usage: Usage;
}

export interface ModelInfo {
  id: string;
  displayName: string;
  capabilities: AiTask[];
}

export interface AiAdapter {
  readonly key: AiProviderKey;
  listModels(): Promise<ModelInfo[]>;
  generateText(req: TextRequest): Promise<TextResult>;
  /** Returns raw JSON text; callers validate it against their own schema. */
  generateJson(req: JsonRequest): Promise<TextResult>;
  generateImage?(req: ImageRequest): Promise<ImageResult>;
  editImage?(req: ImageEditRequest): Promise<ImageResult>;
}

export type AiErrorKind = "auth" | "rate_limit" | "bad_request" | "refusal" | "server" | "network" | "unsupported";

/** Normalised provider error. Messages are safe to show to admins (never contain the API key). */
export class AiProviderError extends Error {
  constructor(
    readonly provider: AiProviderKey,
    readonly kind: AiErrorKind,
    message: string,
    readonly status?: number,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
  get retryable() {
    return this.kind === "rate_limit" || this.kind === "server" || this.kind === "network";
  }
}

export function kindFromStatus(status: number): AiErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limit";
  if (status >= 500) return "server";
  return "bad_request";
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
let fetchOverride: FetchLike | undefined;
/** Test hook: route all AI provider HTTP traffic (including the Anthropic SDK) to a fake. */
export function setAiFetch(f: FetchLike | undefined) {
  fetchOverride = f;
}
export function aiFetch(): FetchLike {
  return fetchOverride ?? ((input, init) => fetch(input, init));
}
