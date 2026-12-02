"use client";
import * as React from "react";
import Link from "next/link";
import { Bot, LoaderCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";

interface Answer {
  answer: string;
  highlights: { label: string; value: string }[];
  recommendations: { type: string; level: string; target: string; rationale: string; suggestedAction: string; confidence: string }[];
  caveats: string[];
  disclaimer: string;
  provider: string | null;
  model: string | null;
  range: { from: string; to: string };
}

const TYPE_LABEL: Record<string, string> = {
  pause: "Consider pausing",
  scale_up: "Consider scaling",
  reduce_budget: "Consider reducing budget",
  refresh_creative: "Refresh creative",
  test_new_creative: "Test new creative",
  adjust_targeting: "Adjust targeting",
  investigate: "Investigate",
  keep: "Keep running",
};

export function AnalyticsAssistant({ suggestions, companyId, days }: { suggestions: string[]; companyId: string | null; days: number }) {
  const [question, setQuestion] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [answers, setAnswers] = React.useState<{ q: string; a: Answer }[]>([]);

  async function ask(q: string) {
    if (q.trim().length < 5) return;
    setBusy(true);
    setError(null);
    try {
      const a = await api<Answer>("/api/analytics/assistant", { method: "POST", body: { question: q, days, companyId: companyId ?? undefined } });
      setAnswers((x) => [{ q, a }, ...x].slice(0, 5));
      setQuestion("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The assistant failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="h-fit 2xl:sticky 2xl:top-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="size-4" /> AI analytics assistant
        </CardTitle>
        <CardDescription>Answers from your synced data for the last {days} days{companyId ? " for the selected company" : ""}. Suggestions only — nothing is changed.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button key={s} type="button" disabled={busy} onClick={() => ask(s)} className="rounded-full border px-2.5 py-1 text-left text-[11px] text-muted-foreground hover:bg-accent disabled:opacity-50">
              {s}
            </button>
          ))}
        </div>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
        >
          <Textarea aria-label="Question" rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about your campaigns, creatives or companies…" maxLength={1000} />
          <Button type="submit" size="sm" disabled={busy || question.trim().length < 5}>
            {busy ? <LoaderCircle className="animate-spin" /> : <Send />} Ask
          </Button>
        </form>
        {error ? <Alert variant="error">{error}</Alert> : null}
        {busy && !answers.length ? <p className="text-xs text-muted-foreground">Analysing your data…</p> : null}
        {answers.map(({ q, a }, i) => (
          <div key={i} className="space-y-2 border-t pt-3 text-sm">
            <p className="text-xs font-medium text-muted-foreground">Q: {q}</p>
            <p className="whitespace-pre-line">{a.answer}</p>
            {a.highlights.length ? (
              <div className="flex flex-wrap gap-1.5">
                {a.highlights.map((h, k) => (
                  <span key={k} className="rounded-md border bg-muted/40 px-2 py-1 text-[11px]">
                    <span className="text-muted-foreground">{h.label}:</span> <span className="font-medium">{h.value}</span>
                  </span>
                ))}
              </div>
            ) : null}
            {a.recommendations.length ? (
              <ul className="space-y-1.5">
                {a.recommendations.map((r, k) => (
                  <li key={k} className="rounded-md border p-2 text-xs">
                    <p className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={r.type === "pause" || r.type === "reduce_budget" ? "warning" : "secondary"}>{TYPE_LABEL[r.type] ?? r.type}</Badge>
                      <span className="font-medium">{r.target}</span>
                      <span className="text-muted-foreground">({r.level}, {r.confidence} confidence)</span>
                    </p>
                    <p className="mt-1">{r.suggestedAction}</p>
                    <p className="text-muted-foreground">{r.rationale}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            {a.caveats.length ? <p className="text-[11px] text-muted-foreground">Caveats: {a.caveats.join(" ")}</p> : null}
            <p className="text-[11px] text-muted-foreground">
              {a.disclaimer} {a.recommendations.length ? <Link href="/meta-ads" className="text-primary hover:underline">Open Meta Ads Manager</Link> : null}
            </p>
            {a.model ? <p className="text-[10px] text-muted-foreground">{a.provider} · {a.model}</p> : null}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
