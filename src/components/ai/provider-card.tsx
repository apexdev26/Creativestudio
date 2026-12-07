"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, ExternalLink, LoaderCircle, PlugZap, Trash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Checkbox, Field, Input, Select } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";

export interface ProviderView {
  providerKey: "openai" | "anthropic" | "gemini" | "leonardo";
  name: string;
  tasks: ("text" | "image" | "analysis")[];
  keyHint: string;
  docsUrl: string;
  configured: boolean;
  keyHintMasked: string | null;
  isEnabled: boolean;
  isDefault: boolean;
  defaultModels: Partial<Record<"text" | "image" | "analysis", string>>;
  limits: { monthlyBudgetUsd: number | null; requestsPerMinute: number | null };
  status: "untested" | "ok" | "error";
  lastTestedAt: string | null;
  lastError: string | null;
  monthSpend: number;
}

export function ProviderCard({ p, models, canManage }: { p: ProviderView; models: { modelId: string; capabilities: string[]; isEnabled: boolean }[]; canManage: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [apiKey, setApiKey] = React.useState("");

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const num = (k: string) => {
      const v = String(fd.get(k) ?? "").trim();
      return v === "" ? null : Number(v);
    };
    setBusy("save");
    setMsg(null);
    try {
      await api("/api/ai/providers", {
        method: "POST",
        body: {
          providerKey: p.providerKey,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          isEnabled: fd.get("isEnabled") === "on",
          isDefault: fd.get("isDefault") === "on",
          defaultModels: Object.fromEntries(p.tasks.map((t) => [t, (fd.get(`model-${t}`) as string) || null])),
          limits: { monthlyBudgetUsd: num("budget"), requestsPerMinute: num("rpm") },
        },
      });
      setApiKey("");
      setMsg({ kind: "success", text: apiKey ? "Saved. Run “Test connection” to verify the key and load models." : "Saved." });
      router.refresh();
    } catch (err) {
      setMsg({ kind: "error", text: err instanceof ApiError ? err.message : "Save failed" });
    } finally {
      setBusy(null);
    }
  }
  async function test() {
    setBusy("test");
    setMsg(null);
    try {
      const r = await api<{ ok: boolean; models?: number; error?: string }>(`/api/ai/providers/${p.providerKey}/test`, { method: "POST" });
      setMsg(r.ok ? { kind: "success", text: `Connected. ${r.models} models available.` } : { kind: "error", text: r.error ?? "Test failed" });
      router.refresh();
    } catch (err) {
      setMsg({ kind: "error", text: err instanceof ApiError ? err.message : "Test failed" });
    } finally {
      setBusy(null);
    }
  }
  async function remove() {
    if (!confirm(`Remove ${p.name}? The stored API key is deleted.`)) return;
    setBusy("remove");
    try {
      await api(`/api/ai/providers/${p.providerKey}`, { method: "DELETE" });
      router.refresh();
    } catch (err) {
      setMsg({ kind: "error", text: err instanceof ApiError ? err.message : "Remove failed" });
    } finally {
      setBusy(null);
    }
  }

  const statusBadge = !p.configured ? (
    <Badge variant="outline">Not connected</Badge>
  ) : p.status === "ok" ? (
    <Badge variant="success">
      <CircleCheck className="size-3" /> Connected
    </Badge>
  ) : p.status === "error" ? (
    <Badge variant="destructive">Error</Badge>
  ) : (
    <Badge variant="warning">Untested</Badge>
  );

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              {p.name} {p.isDefault ? <Badge>Default</Badge> : null}
            </CardTitle>
            <CardDescription>
              Tasks: {p.tasks.join(", ")} ·{" "}
              <a href={p.docsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 hover:underline">
                Get an API key <ExternalLink className="size-3" />
              </a>
            </CardDescription>
          </div>
          {statusBadge}
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="flex flex-col gap-3">
          {msg ? <Alert variant={msg.kind}>{msg.text}</Alert> : null}
          {p.lastError && p.status === "error" && !msg ? <Alert variant="error">{p.lastError}</Alert> : null}
          <Field label={p.configured ? `API key (stored ${p.keyHintMasked ?? ""}; leave blank to keep)` : "API key"} htmlFor={`key-${p.providerKey}`}>
            <Input id={`key-${p.providerKey}`} type="password" autoComplete="off" placeholder={p.keyHint} value={apiKey} onChange={(e) => setApiKey(e.target.value)} disabled={!canManage} />
          </Field>
          <p className="text-[11px] text-muted-foreground">
            {p.providerKey === "leonardo"
              ? "Leonardo web-app plans don't include API access: in the Leonardo app open API Access, buy API credits and create a key. Leonardo is used for images only — keep another provider for copy and analysis."
              : "Chat subscriptions (ChatGPT, Claude, Gemini apps) don't include API access — use a key from the provider's developer console."}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            {p.tasks.map((t) => {
              const opts = models.filter((m) => m.capabilities.includes(t) && m.isEnabled);
              const current = p.defaultModels[t] ?? "";
              return (
                <Field key={t} label={`Default ${t} model`} htmlFor={`m-${p.providerKey}-${t}`}>
                  <Select id={`m-${p.providerKey}-${t}`} name={`model-${t}`} defaultValue={current} disabled={!canManage || !p.configured}>
                    <option value="">None</option>
                    {current && !opts.some((o) => o.modelId === current) ? <option value={current}>{current}</option> : null}
                    {opts.map((o) => (
                      <option key={o.modelId} value={o.modelId}>
                        {o.modelId}
                      </option>
                    ))}
                  </Select>
                </Field>
              );
            })}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Monthly budget (USD, estimated)" htmlFor={`b-${p.providerKey}`} hint={`Spent this month: $${p.monthSpend.toFixed(2)}`}>
              <Input id={`b-${p.providerKey}`} name="budget" type="number" min={0} step="0.01" defaultValue={p.limits.monthlyBudgetUsd ?? ""} placeholder="No cap" disabled={!canManage} />
            </Field>
            <Field label="Requests per minute" htmlFor={`r-${p.providerKey}`}>
              <Input id={`r-${p.providerKey}`} name="rpm" type="number" min={1} defaultValue={p.limits.requestsPerMinute ?? ""} placeholder="No cap" disabled={!canManage} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox name="isEnabled" defaultChecked={p.configured ? p.isEnabled : true} disabled={!canManage} /> Enabled
            </label>
            <label className="flex items-center gap-2">
              <Checkbox name="isDefault" defaultChecked={p.isDefault} disabled={!canManage} /> Default provider
            </label>
          </div>
          {canManage ? (
            <div className="flex flex-wrap justify-end gap-2">
              {p.configured ? (
                <>
                  <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={remove} disabled={!!busy}>
                    <Trash /> Remove
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={test} disabled={!!busy}>
                    {busy === "test" ? <LoaderCircle className="animate-spin" /> : <PlugZap />} Test connection
                  </Button>
                </>
              ) : null}
              <Button type="submit" size="sm" disabled={!!busy || (!p.configured && apiKey.trim().length < 10)}>
                {busy === "save" ? <LoaderCircle className="animate-spin" /> : null} {p.configured ? "Save" : "Connect"}
              </Button>
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
