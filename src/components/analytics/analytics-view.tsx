"use client";
import * as React from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Badge, Checkbox, Select } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any> & { key: string; label: string; currency: string | null };

const money = (v: number | null | undefined, c: string | null) => {
  if (v === null || v === undefined) return "—";
  try {
    return v.toLocaleString("en-US", { style: "currency", currency: c || "USD", maximumFractionDigits: v >= 100 ? 0 : 2 });
  } catch {
    return v.toFixed(2);
  }
};
const num = (v: number | null | undefined, d = 0) => (v === null || v === undefined ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: d }));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v.toFixed(2)}%`);

const KPIS: { key: string; label: string; kind: "money" | "num" | "pct" | "x" | "dec"; better: "up" | "down"; hint?: string }[] = [
  { key: "spend", label: "Spend", kind: "money", better: "up" },
  { key: "impressions", label: "Impressions", kind: "num", better: "up" },
  { key: "reach", label: "Reach*", kind: "num", better: "up", hint: "Sum of daily reach (approximate)" },
  { key: "frequency", label: "Frequency*", kind: "dec", better: "down", hint: "Approximate" },
  { key: "clicks", label: "Clicks", kind: "num", better: "up" },
  { key: "linkClicks", label: "Link clicks", kind: "num", better: "up" },
  { key: "ctr", label: "CTR", kind: "pct", better: "up" },
  { key: "cpc", label: "CPC", kind: "money", better: "down" },
  { key: "cpm", label: "CPM", kind: "money", better: "down" },
  { key: "leads", label: "Leads", kind: "num", better: "up" },
  { key: "cpl", label: "Cost per lead", kind: "money", better: "down" },
  { key: "conversions", label: "Conversions", kind: "num", better: "up" },
  { key: "conversionRate", label: "Conversion rate", kind: "pct", better: "up", hint: "(Leads + conversions) / link clicks" },
  { key: "costPerConversion", label: "Cost per conversion", kind: "money", better: "down" },
  { key: "roas", label: "ROAS", kind: "x", better: "up" },
  { key: "engagement", label: "Engagement", kind: "num", better: "up" },
  { key: "videoViews", label: "Video views", kind: "num", better: "up" },
];

function fmtKpi(kind: string, v: number | null, c: string | null) {
  return kind === "money" ? money(v, c) : kind === "pct" ? pct(v) : kind === "x" ? (v === null || v === undefined ? "—" : `${v.toFixed(2)}x`) : kind === "dec" ? num(v, 2) : num(v);
}

export function KpiGrid({ totals, previous }: { totals: Row[]; previous: Row[] }) {
  if (!totals.length) return <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">No synced performance data for this period and filter.</p>;
  return (
    <div className="space-y-3">
      {totals.map((t) => {
        const p = previous.find((x) => x.currency === t.currency);
        return (
          <div key={t.currency ?? "?"}>
            {totals.length > 1 ? <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t.currency}</p> : null}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {KPIS.map((k) => {
                const v = t[k.key] as number | null;
                const pv = p ? (p[k.key] as number | null) : null;
                const delta = v !== null && pv ? ((v - pv) / pv) * 100 : null;
                const good = delta === null ? null : k.better === "up" ? delta >= 0 : delta <= 0;
                return (
                  <div key={k.key} className="rounded-lg border bg-card p-3" title={k.hint}>
                    <p className="text-[11px] text-muted-foreground">{k.label}</p>
                    <p className="mt-0.5 text-lg font-semibold tabular-nums">{fmtKpi(k.kind, v, t.currency)}</p>
                    {delta !== null && Number.isFinite(delta) ? (
                      <p className={cn("flex items-center gap-0.5 text-[11px] tabular-nums", good ? "text-success" : "text-destructive")}>
                        {delta >= 0 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
                        {Math.abs(delta).toFixed(1)}% vs prev.
                      </p>
                    ) : (
                      <p className="text-[11px] text-muted-foreground">{p ? "—" : "no prior data"}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const SERIES_METRICS = [
  { key: "spend", label: "Spend", money: true },
  { key: "leads", label: "Leads" },
  { key: "clicks", label: "Clicks" },
  { key: "impressions", label: "Impressions" },
  { key: "conversions", label: "Conversions" },
  { key: "ctr", label: "CTR %" },
  { key: "cpl", label: "Cost per lead", money: true },
];
const tick = { fontSize: 11, fill: "var(--muted-foreground)" };
const tooltipStyle = { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--popover-foreground)" };

export function DailyChart({ series, currencies }: { series: Row[]; currencies: string[] }) {
  const [metric, setMetric] = React.useState("spend");
  const [currency, setCurrency] = React.useState(currencies[0] ?? null);
  const def = SERIES_METRICS.find((m) => m.key === metric)!;
  const data = series.filter((s) => (s.currency ?? null) === currency).map((s) => ({ day: s.key, value: s[metric] ?? null }));
  const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">Daily performance</p>
        <Select aria-label="Chart metric" className="h-8 w-auto text-xs" value={metric} onChange={(e) => setMetric(e.target.value)}>
          {SERIES_METRICS.map((m) => (
            <option key={m.key} value={m.key}>
              {m.label}
            </option>
          ))}
        </Select>
        {currencies.length > 1 ? (
          <Select aria-label="Currency" className="h-8 w-auto text-xs" value={currency ?? ""} onChange={(e) => setCurrency(e.target.value)}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        ) : null}
      </div>
      {data.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No daily data in this range.</p>
      ) : (
        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="day" tickFormatter={fmtDay} tick={tick} tickLine={false} axisLine={false} interval="preserveStartEnd" />
              <YAxis tick={tick} tickLine={false} axisLine={false} width={60} tickFormatter={(v) => (def.money ? money(Number(v), currency) : num(Number(v), 1))} />
              <Tooltip labelFormatter={(l) => fmtDay(String(l))} formatter={(v) => [def.money ? money(Number(v), currency) : num(Number(v), 2), def.label]} contentStyle={tooltipStyle} />
              <Line type="monotone" dataKey="value" stroke="var(--primary)" strokeWidth={2} dot={data.length < 32} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

const COLS: { key: string; label: string; kind: "money" | "num" | "pct" | "x" | "dec" }[] = [
  { key: "spend", label: "Spend", kind: "money" },
  { key: "impressions", label: "Impr.", kind: "num" },
  { key: "clicks", label: "Clicks", kind: "num" },
  { key: "ctr", label: "CTR", kind: "pct" },
  { key: "cpc", label: "CPC", kind: "money" },
  { key: "cpm", label: "CPM", kind: "money" },
  { key: "leads", label: "Leads", kind: "num" },
  { key: "cpl", label: "CPL", kind: "money" },
  { key: "conversions", label: "Conv.", kind: "num" },
  { key: "roas", label: "ROAS", kind: "x" },
];

export function BreakdownTable({ by, rows }: { by: string; rows: Row[] }) {
  const time = by === "day" || by === "week" || by === "month";
  const [sort, setSort] = React.useState<{ key: string; dir: 1 | -1 }>(time ? { key: "key", dir: 1 } : { key: "spend", dir: -1 });
  const [selected, setSelected] = React.useState<string[]>([]);
  const [metric, setMetric] = React.useState("spend");
  const sorted = [...rows].sort((a, b) => {
    const av = a[sort.key];
    const bv = b[sort.key];
    if (av === bv) return 0;
    if (av === null || av === undefined) return 1;
    if (bv === null || bv === undefined) return -1;
    return (typeof av === "number" ? av - bv : String(av).localeCompare(String(bv))) * sort.dir;
  });
  const rowId = (r: Row) => `${r.key}|${r.currency}`;
  const compare = rows.filter((r) => selected.includes(rowId(r)));
  const compareCurrencies = new Set(compare.map((r) => r.currency));
  const metricDef = COLS.find((c) => c.key === metric)!;
  const header = (k: string, label: string, right = true) => (
    <th key={k} className={cn("cursor-pointer whitespace-nowrap px-2 py-2 text-xs font-medium text-muted-foreground hover:text-foreground", right && "text-right")} onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? ((-s.dir) as 1 | -1) : k === "label" || k === "key" ? 1 : -1 }))}>
      {label}
      {sort.key === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
    </th>
  );
  if (!rows.length) return <p className="p-4 text-sm text-muted-foreground">No data for this breakdown.</p>;
  return (
    <div>
      {compare.length >= 2 ? (
        <div className="border-b p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Comparison</p>
            <Select aria-label="Comparison metric" className="h-8 w-auto text-xs" value={metric} onChange={(e) => setMetric(e.target.value)}>
              {COLS.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </Select>
            <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setSelected([])}>
              clear
            </button>
          </div>
          {metricDef.kind === "money" && compareCurrencies.size > 1 ? (
            <p className="text-xs text-muted-foreground">Selected rows use different currencies — pick a non-money metric to compare them.</p>
          ) : (
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={compare.map((r) => ({ name: r.label.slice(0, 28), value: r[metric] ?? 0 }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="name" tick={tick} tickLine={false} axisLine={false} interval={0} />
                  <YAxis tick={tick} tickLine={false} axisLine={false} width={60} tickFormatter={(v) => fmtKpi(metricDef.kind, Number(v), compare[0]?.currency ?? null)} />
                  <Tooltip formatter={(v) => [fmtKpi(metricDef.kind, Number(v), compare[0]?.currency ?? null), metricDef.label]} contentStyle={tooltipStyle} />
                  <Bar dataKey="value" fill="var(--primary)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      ) : (
        <p className="border-b px-3 py-2 text-[11px] text-muted-foreground">Tick 2–6 rows to compare them in a chart.</p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b">
            <tr>
              <th className="w-8 px-2" />
              {header(time ? "key" : "label", by === "day" ? "Day" : by === "week" ? "Week of" : by === "month" ? "Month" : by[0]!.toUpperCase() + by.slice(1), false)}
              {COLS.map((c) => header(c.key, c.label))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const id = rowId(r);
              const on = selected.includes(id);
              return (
                <tr key={id} className={cn("border-b last:border-0 hover:bg-muted/40", on && "bg-primary/5")}>
                  <td className="px-2">
                    <Checkbox aria-label={`Compare ${r.label}`} checked={on} disabled={!on && selected.length >= 6} onChange={(e) => setSelected(e.target.checked ? [...selected, id] : selected.filter((x) => x !== id))} />
                  </td>
                  <td className="max-w-[18rem] px-2 py-2">
                    <div className="flex items-center gap-2">
                      {r.thumbnailMediaId ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={`/api/media/${r.thumbnailMediaId}/file`} alt="" className="size-8 shrink-0 rounded border object-cover" loading="lazy" />
                      ) : null}
                      <div className="min-w-0">
                        <p className="truncate font-medium" title={r.label}>
                          {r.label}
                        </p>
                        <p className="truncate text-[10px] text-muted-foreground">
                          {[r.company_name, r.campaign_name, r.objective?.replace("OUTCOME_", "").toLowerCase(), r.meta_id, r.ads ? `${r.ads} ad(s)` : null].filter(Boolean).join(" · ")}
                          {r.currency ? ` · ${r.currency}` : ""}
                        </p>
                      </div>
                      {r.effective_status || r.status ? <Badge variant={(r.effective_status ?? r.status) === "ACTIVE" ? "success" : "outline"}>{String(r.effective_status ?? r.status).toLowerCase()}</Badge> : null}
                      {r.creative_variation_id ? <Badge variant="secondary">app</Badge> : null}
                    </div>
                  </td>
                  {COLS.map((c) => (
                    <td key={c.key} className="whitespace-nowrap px-2 py-2 text-right tabular-nums">
                      {fmtKpi(c.kind, r[c.key] ?? null, r.currency)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
