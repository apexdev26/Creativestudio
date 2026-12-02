"use client";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** Daily spend (left axis) and leads (right axis) from synced Meta insights. */
export function SpendLeadsChart({ data, currency }: { data: { day: string; spend: number; leads: number }[]; currency?: string }) {
  const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const money = (v: number) => {
    try {
      return v.toLocaleString("en-US", { style: "currency", currency: currency ?? "USD", maximumFractionDigits: 0 });
    } catch {
      return String(Math.round(v));
    }
  };
  const tick = { fontSize: 11, fill: "var(--muted-foreground)" };
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="day" tickFormatter={fmt} tick={tick} tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis yAxisId="spend" tickFormatter={money} tick={tick} tickLine={false} axisLine={false} width={56} />
          <YAxis yAxisId="leads" orientation="right" allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={32} />
          <Tooltip
            labelFormatter={(l) => fmt(String(l))}
            formatter={(v, name) => (name === "Spend" ? money(Number(v)) : v)}
            contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--popover-foreground)" }}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line yAxisId="spend" type="monotone" dataKey="spend" name="Spend" stroke="var(--primary)" strokeWidth={2} dot={false} />
          <Line yAxisId="leads" type="monotone" dataKey="leads" name="Leads" stroke="var(--success)" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
