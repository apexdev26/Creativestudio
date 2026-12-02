"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoaderCircle, TriangleExclamationPoint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, Badge, Checkbox, EmptyState } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { RECOMMENDATION_LABEL } from "@/lib/automation-catalog";
import { formatMinor } from "@/lib/validation/meta";
import { timeAgo } from "@/lib/utils";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = { r: any; companyName: string | null; decidedByName: string | null };

const ACTIONABLE = new Set(["pause_ad", "pause_campaign", "budget_decrease", "budget_increase"]);

export function RecommendationsTable({ rows }: { rows: Row[] }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState<null | { id: string; token: string; summary: { change: string; adAccount: string; warning: string } }>(null);
  const [ack, setAck] = React.useState(false);

  async function apply(id: string, token?: string) {
    setBusy(id);
    setError(null);
    try {
      const res = await api<any>(`/api/automation/recommendations/${id}/apply`, { method: "POST", body: token ? { confirmationToken: token } : {} });
      if (res.status === "confirmation_required") {
        setAck(false);
        setConfirm({ id, token: res.confirmationToken, summary: res.summary });
      } else {
        setConfirm(null);
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
      setConfirm(null);
    } finally {
      setBusy(null);
    }
  }

  async function dismiss(id: string) {
    setBusy(id);
    setError(null);
    try {
      await api(`/api/automation/recommendations/${id}/dismiss`, { method: "POST" });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  if (!rows.length) return <EmptyState title="No recommendations here" description="Add the 'Daily performance recommendations' workflow (template E) to get them." />;
  return (
    <div className="divide-y">
      {error ? <Alert variant="error" className="m-3">{error}</Alert> : null}
      {rows.map(({ r, companyName, decidedByName }) => (
        <div key={r.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <p className="flex flex-wrap items-center gap-1.5 text-sm">
              <Badge variant={r.kind.startsWith("pause") || r.kind === "budget_decrease" ? "warning" : r.kind === "budget_increase" ? "success" : "secondary"}>{RECOMMENDATION_LABEL[r.kind] ?? r.kind}</Badge>
              <span className="font-medium">{r.targetName}</span>
              <span className="text-xs text-muted-foreground">
                {companyName ?? "All companies"} · {r.source === "ai" ? "AI review" : "rule"} · {timeAgo(r.createdAt)}
              </span>
              {r.autoApplied ? <Badge variant="outline">applied automatically</Badge> : null}
            </p>
            <p className="text-sm">{r.rationale}</p>
            {r.params?.proposedDailyBudget ? (
              <p className="text-xs text-muted-foreground">
                Daily budget {formatMinor(r.params.currentDailyBudget, r.metrics?.currency)} → {formatMinor(r.params.proposedDailyBudget, r.metrics?.currency)}
              </p>
            ) : null}
            {r.metrics?.spend !== undefined ? (
              <p className="text-[11px] text-muted-foreground">
                Last {r.metrics.days} days: spend {Number(r.metrics.spend).toFixed(2)} {r.metrics.currency ?? ""} · leads {r.metrics.leads}
                {r.metrics.cpl !== null && r.metrics.cpl !== undefined ? ` · CPL ${Number(r.metrics.cpl).toFixed(2)}` : ""}
                {r.metrics.avgCpl ? ` (avg ${Number(r.metrics.avgCpl).toFixed(2)})` : ""}
                {r.metrics.ctr !== null && r.metrics.ctr !== undefined ? ` · CTR ${Number(r.metrics.ctr).toFixed(2)}%` : ""}
              </p>
            ) : null}
            {r.resultMessage || decidedByName ? (
              <p className="text-[11px] text-muted-foreground">
                {r.resultMessage}
                {decidedByName ? ` — ${decidedByName}` : ""}
              </p>
            ) : null}
            {r.runId ? (
              <Link href={`/automation/runs/${r.runId}`} className="text-[11px] text-primary hover:underline">
                View run
              </Link>
            ) : null}
          </div>
          {r.status === "open" ? (
            <div className="flex shrink-0 gap-2">
              {ACTIONABLE.has(r.kind) && r.targetId ? (
                <Button size="sm" onClick={() => apply(r.id)} disabled={busy !== null}>
                  {busy === r.id ? <LoaderCircle className="animate-spin" /> : null} Apply…
                </Button>
              ) : (
                <Button asChild size="sm" variant="outline">
                  <Link href="/meta-ads">Review in Ads Manager</Link>
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => dismiss(r.id)} disabled={busy !== null}>
                Dismiss
              </Button>
            </div>
          ) : null}
        </div>
      ))}
      <Dialog open={confirm !== null} onOpenChange={(o) => !o && busy === null && setConfirm(null)}>
        {confirm ? (
          <DialogContent title="Confirm spend-affecting change" description="This change is sent to Meta only after you confirm.">
            <div className="rounded-md border p-3 text-sm">
              <p className="font-medium">{confirm.summary.change}</p>
              <p className="mt-1 text-xs text-muted-foreground">Ad account: {confirm.summary.adAccount}</p>
            </div>
            <Alert variant="warning" className="flex gap-2">
              <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" />
              <span>{confirm.summary.warning}</span>
            </Alert>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} />I understand this may start or increase advertising spend.
            </label>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(null)} disabled={busy !== null}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={!ack || busy !== null} onClick={() => apply(confirm.id, confirm.token)}>
                {busy ? <LoaderCircle className="animate-spin" /> : null} Confirm and send to Meta
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
