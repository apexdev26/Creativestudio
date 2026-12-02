"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, TriangleExclamationPoint } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Checkbox } from "@/components/ui/primitives";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";

type ActionBody = Record<string, unknown> & { action: string };
type Pending = { body: ActionBody; token: string; summary: { change: string; adAccount: string; warning: string } };

/**
 * Runs /api/meta/actions. Spend-affecting actions come back with confirmation_required; we then show the
 * exact change and a spend warning and only resend (with the one-time token) after explicit acknowledgement.
 */
export function useMetaAction() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<Pending | null>(null);
  const [ack, setAck] = React.useState(false);

  const run = React.useCallback(
    async (body: ActionBody) => {
      setBusy(true);
      setError(null);
      try {
        const res = await api<{ status: string; confirmationToken?: string; summary?: Pending["summary"] }>("/api/meta/actions", { method: "POST", body });
        if (res.status === "confirmation_required" && res.confirmationToken && res.summary) {
          setAck(false);
          setPending({ body, token: res.confirmationToken, summary: res.summary });
        } else router.refresh();
      } catch (e) {
        setError(e instanceof ApiError ? e.message : "Request failed");
      } finally {
        setBusy(false);
      }
    },
    [router],
  );

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/meta/actions", { method: "POST", body: { ...pending.body, confirmationToken: pending.token } });
      setPending(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };

  const dialog = (
    <Dialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
      <DialogContent title="Confirm spend-affecting change" description="Review this change carefully. It is sent to Meta only after you confirm.">
        {pending ? (
          <div className="flex flex-col gap-3">
            <div className="rounded-md border p-3 text-sm">
              <p className="font-medium">{pending.summary.change}</p>
              <p className="mt-1 text-xs text-muted-foreground">Ad account: {pending.summary.adAccount}</p>
            </div>
            <Alert variant="warning" className="flex gap-2">
              <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" />
              <span>{pending.summary.warning}</span>
            </Alert>
            {error ? <Alert variant="error">{error}</Alert> : null}
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              I understand this may start or increase advertising spend.
            </label>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => setPending(null)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={!ack || busy}>
            {busy ? <LoaderCircle className="animate-spin" /> : null} Confirm and send to Meta
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { run, busy, error, clearError: () => setError(null), dialog };
}

const STATUS_VARIANT: Record<string, "success" | "warning" | "outline" | "destructive" | "secondary"> = {
  ACTIVE: "success",
  PAUSED: "warning",
  CAMPAIGN_PAUSED: "warning",
  ADSET_PAUSED: "warning",
  ARCHIVED: "outline",
  DELETED: "outline",
  IN_PROCESS: "secondary",
  PENDING_REVIEW: "secondary",
  DISAPPROVED: "destructive",
  WITH_ISSUES: "destructive",
};

export function MetaStatus({ status, effective }: { status: string | null; effective?: string | null }) {
  const s = effective ?? status ?? "UNKNOWN";
  return (
    <span className="flex flex-col items-start gap-0.5">
      <Badge variant={STATUS_VARIANT[s] ?? "secondary"}>{s.replace(/_/g, " ").toLowerCase()}</Badge>
      {effective && status && effective !== status ? <span className="text-[10px] text-muted-foreground">set: {status.toLowerCase()}</span> : null}
    </span>
  );
}
