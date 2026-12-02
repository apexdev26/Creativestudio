"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Checkbox, EmptyState, Input, Select, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";

export interface ModelRow {
  id: string;
  providerKey: string;
  modelId: string;
  capabilities: string[];
  inputPricePerM: number | null;
  outputPricePerM: number | null;
  imagePrice: number | null;
  isEnabled: boolean;
}

function PriceInput({ id, field, value, disabled }: { id: string; field: "inputPricePerM" | "outputPricePerM" | "imagePrice"; value: number | null; disabled: boolean }) {
  const router = useRouter();
  const [v, setV] = React.useState(value === null ? "" : String(value));
  async function commit() {
    const next = v.trim() === "" ? null : Number(v);
    if (next === value || (next !== null && !Number.isFinite(next))) return;
    await api(`/api/ai/models/${id}`, { method: "PATCH", body: { [field]: next } }).catch((e) => alert(e instanceof ApiError ? e.message : "Update failed"));
    router.refresh();
  }
  return <Input value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} inputMode="decimal" placeholder="—" className="h-8 w-24 text-right text-xs" aria-label={field} disabled={disabled} />;
}

export function ModelsTable({ rows, canManage, providers }: { rows: ModelRow[]; canManage: boolean; providers: { key: string; name: string }[] }) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  async function toggle(r: ModelRow) {
    await api(`/api/ai/models/${r.id}`, { method: "PATCH", body: { isEnabled: !r.isEnabled } }).catch((e) => setError(e instanceof ApiError ? e.message : "Failed"));
    router.refresh();
  }
  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    try {
      await api("/api/ai/models", { method: "POST", body: { providerKey: fd.get("providerKey"), modelId: fd.get("modelId"), capabilities: fd.getAll("cap") } });
      (e.target as HTMLFormElement).reset();
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed");
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        Models are discovered with “Test connection”. Prices (USD) drive cost estimates and budget caps; Anthropic prices are prefilled from published rates and can be edited. Models without prices are counted but not costed.
      </p>
      {error ? <Alert variant="error">{error}</Alert> : null}
      {rows.length === 0 ? (
        <EmptyState title="No models yet" description="Connect a provider and run Test connection." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Provider</TH>
              <TH>Model</TH>
              <TH>Tasks</TH>
              <TH className="text-right">Input $/1M</TH>
              <TH className="text-right">Output $/1M</TH>
              <TH className="text-right">$/image</TH>
              <TH>Enabled</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id}>
                <TD className="text-xs">{r.providerKey}</TD>
                <TD className="font-mono text-xs">{r.modelId}</TD>
                <TD className="text-xs">{r.capabilities.join(", ")}</TD>
                <TD className="text-right">
                  <PriceInput id={r.id} field="inputPricePerM" value={r.inputPricePerM} disabled={!canManage} />
                </TD>
                <TD className="text-right">
                  <PriceInput id={r.id} field="outputPricePerM" value={r.outputPricePerM} disabled={!canManage} />
                </TD>
                <TD className="text-right">
                  <PriceInput id={r.id} field="imagePrice" value={r.imagePrice} disabled={!canManage} />
                </TD>
                <TD>
                  <Checkbox checked={r.isEnabled} onChange={() => toggle(r)} disabled={!canManage} aria-label={`Enable ${r.modelId}`} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {canManage ? (
        <form onSubmit={add} className="flex flex-wrap items-end gap-2 rounded-md border p-3">
          <Select name="providerKey" aria-label="Provider" className="h-8 w-40 text-xs">
            {providers.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </Select>
          <Input name="modelId" placeholder="Model id" className="h-8 w-56 text-xs" required />
          {["text", "image", "analysis"].map((c) => (
            <label key={c} className="flex items-center gap-1 text-xs">
              <Checkbox name="cap" value={c} defaultChecked={c !== "image"} /> {c}
            </label>
          ))}
          <Button type="submit" size="sm" variant="outline">
            <Plus /> Add model
          </Button>
        </form>
      ) : null}
    </div>
  );
}
