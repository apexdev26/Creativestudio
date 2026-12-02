"use client";
import * as React from "react";
import Link from "next/link";
import { LoaderCircle, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";

type Task = "enhance" | "copy" | "analyze" | "image";

interface CopyResult {
  variations: { headline: string; primaryText: string; description: string; cta: string; rationale: string }[];
}
interface AnalysisResult {
  status: "pass" | "needs_review" | "high_risk";
  summary: string;
  findings: { area: string; severity: string; issue: string; suggestion: string }[];
  missingDisclaimers: string[];
  disclaimer: string;
}
type Meta = { provider: string; model: string; costUsd: number | null };

export function AiPlayground({ companies, providers }: { companies: { id: string; name: string }[]; providers: { key: string; name: string; configured: boolean }[] }) {
  const [task, setTask] = React.useState<Task>("enhance");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<{ task: Task; data: unknown } | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const common = { companyId: fd.get("companyId"), providerKey: fd.get("providerKey") || undefined, quality: fd.get("quality") || undefined };
    setPending(true);
    setError(null);
    setResult(null);
    try {
      let data: unknown;
      if (task === "enhance") data = await api("/api/ai/enhance-prompt", { method: "POST", body: { ...common, prompt: fd.get("text"), objective: fd.get("objective") || undefined } });
      else if (task === "copy") data = await api("/api/ai/generate-text", { method: "POST", body: { ...common, brief: fd.get("text"), variations: Number(fd.get("variations") || 3) } });
      else if (task === "analyze") {
        const body = new FormData();
        body.append("data", JSON.stringify({ ...common, headline: fd.get("headline"), primaryText: fd.get("text"), cta: fd.get("cta"), destinationUrl: fd.get("url") }));
        const img = fd.get("image");
        if (img instanceof File && img.size) body.append("image", img);
        data = await api("/api/ai/analyze-creative", { method: "POST", body });
      } else data = await api("/api/ai/generate-image", { method: "POST", body: { companyId: common.companyId, providerKey: common.providerKey, prompt: fd.get("text"), size: fd.get("size"), count: Number(fd.get("count") || 1) } });
      setResult({ task, data });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Request failed");
    } finally {
      setPending(false);
    }
  }

  const meta = (d: unknown) => {
    const m = d as Meta;
    return (
      <p className="text-[11px] text-muted-foreground">
        {m.provider} · {m.model} · {m.costUsd === null ? "cost unknown (set model prices)" : `≈ $${m.costUsd.toFixed(4)}`}
      </p>
    );
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[420px_1fr]">
      <Card>
        <CardHeader>
          <CardTitle>Try an AI task</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ["enhance", "Enhance prompt"],
                  ["copy", "Ad copy"],
                  ["analyze", "Compliance check"],
                  ["image", "Image (job)"],
                ] as [Task, string][]
              ).map(([k, label]) => (
                <Button key={k} type="button" size="sm" variant={task === k ? "default" : "outline"} onClick={() => setTask(k)}>
                  {label}
                </Button>
              ))}
            </div>
            <Field label="Company" htmlFor="pg-company">
              <Select id="pg-company" name="companyId" required>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Provider" htmlFor="pg-provider">
                <Select id="pg-provider" name="providerKey" defaultValue="">
                  <option value="">Company / org default</option>
                  {providers
                    .filter((p) => p.configured)
                    .map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.name}
                      </option>
                    ))}
                </Select>
              </Field>
              {task !== "image" ? (
                <Field label="Quality" htmlFor="pg-quality">
                  <Select id="pg-quality" name="quality" defaultValue="medium">
                    <option value="low">Low (fast, cheap)</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </Select>
                </Field>
              ) : (
                <Field label="Size" htmlFor="pg-size">
                  <Select id="pg-size" name="size" defaultValue="1024x1024">
                    <option value="1024x1024">Square 1024×1024</option>
                    <option value="1024x1536">Portrait 1024×1536</option>
                    <option value="1536x1024">Landscape 1536×1024</option>
                  </Select>
                </Field>
              )}
            </div>
            {task === "analyze" ? (
              <>
                <Field label="Headline" htmlFor="pg-headline">
                  <Input id="pg-headline" name="headline" />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="CTA" htmlFor="pg-cta">
                    <Input id="pg-cta" name="cta" placeholder="LEARN_MORE" />
                  </Field>
                  <Field label="Destination URL" htmlFor="pg-url">
                    <Input id="pg-url" name="url" placeholder="https://" />
                  </Field>
                </div>
              </>
            ) : null}
            <Field label={task === "enhance" ? "Basic prompt" : task === "copy" ? "Brief" : task === "analyze" ? "Primary text" : "Image prompt"} htmlFor="pg-text">
              <Textarea id="pg-text" name="text" rows={5} required={task !== "analyze"} placeholder="e.g. Lead-generation creatives promoting Structured Family Caregiving…" />
            </Field>
            {task === "enhance" ? (
              <Field label="Campaign objective" htmlFor="pg-obj">
                <Input id="pg-obj" name="objective" placeholder="Leads" />
              </Field>
            ) : null}
            {task === "copy" ? (
              <Field label="Variations" htmlFor="pg-var">
                <Input id="pg-var" name="variations" type="number" min={1} max={10} defaultValue={3} />
              </Field>
            ) : null}
            {task === "image" ? (
              <Field label="Number of images" htmlFor="pg-count">
                <Input id="pg-count" name="count" type="number" min={1} max={4} defaultValue={1} />
              </Field>
            ) : null}
            {task === "analyze" ? (
              <Field label="Creative image (optional)" htmlFor="pg-image">
                <Input id="pg-image" name="image" type="file" accept="image/png,image/jpeg,image/webp" className="py-1" />
              </Field>
            ) : null}
            <Button type="submit" disabled={pending || companies.length === 0}>
              {pending ? <LoaderCircle className="animate-spin" /> : <Sparkles />} Run
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Result</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {error ? <Alert variant="error">{error}</Alert> : null}
          {!result && !error ? <p className="text-sm text-muted-foreground">Results appear here. Outputs are suggestions for review — nothing is published.</p> : null}
          {result?.task === "enhance" ? (
            <>
              <Textarea readOnly rows={10} value={(result.data as { enhancedPrompt: string }).enhancedPrompt} />
              <ul className="list-disc pl-5 text-sm text-muted-foreground">
                {(result.data as { notes: string[] }).notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
              {meta(result.data)}
            </>
          ) : null}
          {result?.task === "copy" ? (
            <>
              <div className="grid gap-3 md:grid-cols-2">
                {(result.data as CopyResult).variations.map((v, i) => (
                  <div key={i} className="rounded-md border p-3 text-sm">
                    <p className="font-semibold">{v.headline}</p>
                    <p className="mt-1 whitespace-pre-wrap">{v.primaryText}</p>
                    {v.description ? <p className="mt-1 text-xs text-muted-foreground">{v.description}</p> : null}
                    <Badge variant="secondary" className="mt-2">
                      {v.cta}
                    </Badge>
                    <p className="mt-2 text-[11px] text-muted-foreground">{v.rationale}</p>
                  </div>
                ))}
              </div>
              {meta(result.data)}
            </>
          ) : null}
          {result?.task === "analyze" ? (
            (() => {
              const a = result.data as AnalysisResult;
              return (
                <>
                  <div className="flex items-center gap-2">
                    <Badge variant={a.status === "pass" ? "success" : a.status === "needs_review" ? "warning" : "destructive"}>{a.status.replace("_", " ")}</Badge>
                    <span className="text-sm">{a.summary}</span>
                  </div>
                  <ul className="flex flex-col gap-2">
                    {a.findings.map((f, i) => (
                      <li key={i} className="rounded-md border p-2 text-sm">
                        <span className="mr-2">
                          <Badge variant={f.severity === "high" ? "destructive" : f.severity === "warning" ? "warning" : "secondary"}>{f.severity}</Badge> <Badge variant="outline">{f.area}</Badge>
                        </span>
                        {f.issue}
                        <p className="mt-1 text-xs text-muted-foreground">Suggestion: {f.suggestion}</p>
                      </li>
                    ))}
                  </ul>
                  {a.missingDisclaimers.length ? <Alert variant="warning">Missing disclaimers: {a.missingDisclaimers.join("; ")}</Alert> : null}
                  <Alert variant="info">{a.disclaimer}</Alert>
                  {meta(result.data)}
                </>
              );
            })()
          ) : null}
          {result?.task === "image" ? (
            <Alert variant="success">
              Image job queued. Track it in the{" "}
              <Link href="/ai-integrations?tab=jobs" className="underline">
                Jobs tab
              </Link>
              .
            </Alert>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
