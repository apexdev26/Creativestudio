import "server-only";
import type { AiProviderKey } from "@/server/db/schema";
import type { AiAdapter } from "./types";
import { AnthropicAdapter } from "./anthropic";
import { OpenAIAdapter } from "./openai";
import { GeminiAdapter } from "./gemini";
import { LeonardoAdapter } from "./leonardo";

/** Provider registry. Adding a provider = implement AiAdapter + add an entry here (and to AI_PROVIDERS). */
export const PROVIDER_INFO: Record<AiProviderKey, { name: string; tasks: ("text" | "image" | "analysis")[]; keyHint: string; docsUrl: string }> = {
  anthropic: { name: "Anthropic (Claude)", tasks: ["text", "analysis"], keyHint: "sk-ant-…", docsUrl: "https://platform.claude.com/settings/keys" },
  openai: { name: "OpenAI", tasks: ["text", "image", "analysis"], keyHint: "sk-…", docsUrl: "https://platform.openai.com/api-keys" },
  gemini: { name: "Google Gemini", tasks: ["text", "image", "analysis"], keyHint: "AIza…", docsUrl: "https://aistudio.google.com/apikey" },
  // Image generation only. API access is bought separately from the Leonardo web-app plan (API credits).
  leonardo: { name: "Leonardo.Ai", tasks: ["image"], keyHint: "Leonardo API key", docsUrl: "https://docs.leonardo.ai/docs/getting-started" },
};

export function createAdapter(provider: AiProviderKey, apiKey: string): AiAdapter {
  switch (provider) {
    case "anthropic":
      return new AnthropicAdapter(apiKey);
    case "openai":
      return new OpenAIAdapter(apiKey);
    case "gemini":
      return new GeminiAdapter(apiKey);
    case "leonardo":
      return new LeonardoAdapter(apiKey);
  }
}
