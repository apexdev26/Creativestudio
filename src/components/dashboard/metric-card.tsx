import { Card } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export type MetricValue = { value: number; available: true; currency?: string } | { value: null; available: false; reason: string };

export function MetricCard({
  label,
  metric,
  format = "number",
  className,
}: {
  label: string;
  metric: MetricValue;
  format?: "number" | "currency" | "percent";
  className?: string;
}) {
  let display = "—";
  if (metric.available) {
    if (format === "currency") {
      try {
        display = metric.value.toLocaleString("en-US", { style: "currency", currency: metric.currency ?? "USD", maximumFractionDigits: metric.value < 100 ? 2 : 0 });
      } catch {
        display = metric.value.toFixed(2);
      }
    } else if (format === "percent") display = `${metric.value.toFixed(2)}%`;
    else display = metric.value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }
  return (
    <Card className={cn("flex flex-col gap-1 p-4", className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("text-2xl font-semibold tabular-nums tracking-tight", !metric.available && "text-muted-foreground/60")}>{display}</p>
      {!metric.available ? <p className="text-[11px] text-muted-foreground">{metric.reason}</p> : null}
    </Card>
  );
}
