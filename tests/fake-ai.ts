/**
 * In-memory fakes of the Anthropic, OpenAI and Gemini HTTP APIs used by the adapters.
 * Records every request; never touches the network.
 */
export interface AiCall {
  host: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
  url: string;
}

const ENHANCED = { enhancedPrompt: "Warm, trustworthy ad for Homecare Ohio…", notes: ["Added brand colors", "Included disclaimer"] };
const COPY = {
  variations: [
    { headline: "Care at home", primaryText: "Support for family caregivers.", description: "Licensed in Ohio", cta: "LEARN_MORE", rationale: "Empathy angle" },
    { headline: "Get paid to care", primaryText: "See if you qualify.", description: "", cta: "APPLY_NOW", rationale: "Eligibility angle" },
  ],
};
const ANALYSIS = {
  status: "needs_review",
  summary: "One unsubstantiated claim.",
  findings: [{ area: "claims", severity: "warning", issue: "'Best care' is unsubstantiated", suggestion: "Remove superlative" }],
  missingDisclaimers: [],
};
// A real 32×32 PNG so image processing (sharp) can decode fake provider output.
export const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAO0lEQVRIiWMwTjtDU8QwakHaaBCdGU1FxqMZ7cxoUWE8WpqmjVY4xqNVZtpoq+LMaMMrbbTpeGZQt64B41CUTIradjEAAAAASUVORK5CYII=";

/** Creative Studio copy set honouring the requested variation and card counts. */
function creativeSet(allText: string) {
  const n = Number(/Write exactly (\d+) variation/.exec(allText)?.[1] ?? 1);
  const cards = Number(/exactly (\d+) cards/.exec(allText)?.[1] ?? 0);
  const company = /<company_name>([^<]+)<\/company_name>/.exec(allText)?.[1] ?? "Company";
  return {
    adaptedPrompt: `Brief adapted for ${company}`,
    variations: Array.from({ length: n }, (_, i) => ({
      title: `${company} concept ${i + 1}`,
      headline: `${company} headline ${i + 1}`,
      primaryText: `Support for families from ${company}.`,
      description: "Learn more today",
      cta: "LEARN_MORE",
      imagePrompt: `Warm photo of a caregiver, concept ${i + 1}`,
      rationale: `Angle ${i + 1}`,
      cards: Array.from({ length: cards }, (_, k) => ({ headline: `Card ${k + 1}`, description: "Card text", imagePrompt: `Card ${k + 1} visual` })),
    })),
  };
}

function headersToObject(h: HeadersInit | undefined): Record<string, string> {
  if (!h) return {};
  if (h instanceof Headers) return Object.fromEntries(h.entries());
  if (Array.isArray(h)) return Object.fromEntries(h);
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]));
}

const ANALYTICS = {
  answer: "Leads Q4 performed best with 10 leads at a $10.00 CPL.",
  highlights: [{ label: "Best campaign", value: "Leads Q4" }],
  recommendations: [{ type: "scale_up", level: "campaign", target: "Leads Q4", rationale: "Lowest CPL", suggestedAction: "Consider +15% daily budget after review", confidence: "medium" }],
  caveats: ["Two days of data only."],
};

function pick(text: string, allText = text) {
  if (/performance analyst/i.test(text)) return ANALYTICS;
  if (/copywriter and creative director/i.test(text)) return creativeSet(allText);
  if (/creative director/i.test(text)) return ENHANCED;
  if (/ad copy/i.test(text)) return COPY;
  return ANALYSIS;
}

export function createFakeAi() {
  const calls: AiCall[] = [];
  const state = { anthropicRefuse: false, openaiStatus: 200, anthropicStatus: 200, imageFailures: 0, usage: { input: 1000, output: 500 } };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": "req_fake" } });

  async function fetchImpl(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const u = new URL(urlStr);
    const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    let bodyText: string | null = null;
    if (typeof init.body === "string") bodyText = init.body;
    else if (input instanceof Request) bodyText = await input.clone().text();
    const body = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : null;
    calls.push({ host: u.host, method, path: u.pathname, headers: headersToObject(init.headers ?? (input instanceof Request ? input.headers : undefined)), body, url: urlStr });

    if (u.host === "api.anthropic.com") {
      if (state.anthropicStatus !== 200) return json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, state.anthropicStatus);
      if (u.pathname === "/v1/models") {
        return json({ data: [{ type: "model", id: "claude-opus-5-5", display_name: "Claude Opus 5.5", created_at: "2026-10-01T00:00:00Z" }, { type: "model", id: "claude-haiku-5-5", display_name: "Claude Haiku 5.5", created_at: "2026-10-01T00:00:00Z" }], has_more: false, first_id: "claude-opus-5-5", last_id: "claude-haiku-5-5" });
      }
      if (u.pathname === "/v1/messages") {
        const system = String(body?.system ?? "");
        const base = { id: "msg_fake", type: "message", role: "assistant", model: String(body?.model), stop_sequence: null, usage: { input_tokens: state.usage.input, output_tokens: state.usage.output } };
        if (state.anthropicRefuse) return json({ ...base, content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: "declined" } });
        return json({ ...base, content: [{ type: "text", text: JSON.stringify(pick(system, bodyText ?? "")) }], stop_reason: "end_turn" });
      }
    }
    if (u.host === "api.openai.com") {
      if (state.openaiStatus !== 200) return json({ error: { message: "Upstream overloaded", type: "server_error" } }, state.openaiStatus);
      if (u.pathname === "/v1/models") return json({ data: [{ id: "gpt-test-1" }, { id: "gpt-5-pro" }, { id: "gpt-test-pro" }, { id: "gpt-image-test" }, { id: "text-embedding-test" }, { id: "whisper-1" }] });
      if (u.pathname === "/v1/responses") {
        const system = String(body?.instructions ?? "");
        return json({
          model: body?.model,
          status: "completed",
          output: [
            { type: "reasoning", summary: [] },
            { type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(pick(system, bodyText ?? "")) }] },
          ],
          usage: { input_tokens: 900, output_tokens: 400 },
        });
      }
      if (u.pathname === "/v1/chat/completions") {
        // Like the real API: *-pro reasoning models are only served on /v1/responses.
        if (/-pro$/.test(String(body?.model ?? ""))) return json({ error: { message: "This model is only supported in v1/responses and not in v1/chat/completions.", type: "invalid_request_error" } }, 404);
        const messages = (body?.messages ?? []) as { role: string; content: unknown }[];
        const system = String(messages.find((m) => m.role === "system")?.content ?? "");
        return json({ model: body?.model, choices: [{ message: { role: "assistant", content: JSON.stringify(pick(system, bodyText ?? "")), refusal: null }, finish_reason: "stop" }], usage: { prompt_tokens: 800, completion_tokens: 300 } });
      }
      if (u.pathname === "/v1/images/generations") {
        if (state.imageFailures > 0) {
          state.imageFailures--;
          return json({ error: { message: "Image backend overloaded" } }, 503);
        }
        return json({ data: Array.from({ length: Number(body?.n ?? 1) }, () => ({ b64_json: PNG_B64 })), usage: { input_tokens: 50, output_tokens: 0 } });
      }
      if (u.pathname === "/v1/images/edits") {
        const form = init.body instanceof FormData ? init.body : null;
        calls[calls.length - 1]!.body = form ? { model: form.get("model"), prompt: form.get("prompt"), size: form.get("size"), quality: form.get("quality"), hasImage: form.get("image") instanceof Blob } : null;
        return json({ data: [{ b64_json: PNG_B64 }], usage: { input_tokens: 80, output_tokens: 0 } });
      }
    }
    if (u.host === "generativelanguage.googleapis.com") {
      if (u.pathname === "/v1beta/models") return json({ models: [{ name: "models/gemini-test-pro", displayName: "Gemini Test Pro", supportedGenerationMethods: ["generateContent"] }, { name: "models/text-embedding-x", supportedGenerationMethods: ["embedContent"] }] });
      if (u.pathname.endsWith(":generateContent")) {
        const sys = JSON.stringify(body?.systemInstruction ?? "");
        return json({ candidates: [{ content: { parts: [{ text: JSON.stringify(pick(sys)) }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 200 }, modelVersion: "gemini-test-pro" });
      }
    }
    return json({ error: { message: `fake: unhandled ${method} ${urlStr}` } }, 404);
  }

  return { fetchImpl, calls, state };
}
