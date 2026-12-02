"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Play, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Card, CardContent, CardHeader, CardTitle, Checkbox } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/utils";

export function RunNowButton({ id, disabled }: { id: string; disabled?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={disabled || busy}
      title={disabled ? "Enable the workflow first" : undefined}
      onClick={async () => {
        setBusy(true);
        try {
          const run = await api<{ id: string }>(`/api/automation/workflows/${id}/run`, { method: "POST", body: {} });
          router.push(`/automation/runs/${run.id}`);
        } catch (e) {
          alert(e instanceof ApiError ? e.message : "Failed");
          setBusy(false);
        }
      }}
    >
      {busy ? <LoaderCircle className="animate-spin" /> : <Play />} Run now
    </Button>
  );
}

export function SpendControl({ id, enabled, enabledBy, enabledAt, canEnable, hasAutoApply }: { id: string; enabled: boolean; enabledBy: string | null; enabledAt: string | null; canEnable: boolean; hasAutoApply: boolean }) {
  const router = useRouter();
  const [ack, setAck] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function set(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/automation/workflows/${id}/spend`, { method: "POST", body: next ? { enabled: true, acknowledge: true } : { enabled: false } });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? (Object.values(e.fieldErrors)[0] ?? e.message) : "Failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldAlert className="size-4" /> Automatic campaign changes
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {enabled ? (
          <>
            <Alert variant="warning">
              ON — enabled by {enabledBy ?? "—"} {enabledAt ? `on ${formatDateTime(enabledAt)}` : ""}. Matching recommendations to <strong>pause</strong> or <strong>decrease budgets</strong> are applied automatically (max 10 per run) as that user. Budget increases always need a person.
            </Alert>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => set(false)}>
              Turn off
            </Button>
          </>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              OFF — this workflow never changes campaigns. Recommendations wait in the inbox for a person to apply them (budget changes with spend confirmation).
            </p>
            {!hasAutoApply ? (
              <p className="text-xs text-muted-foreground">To use this, tick “apply automatically” for pausing or budget decreases in an <em>Analyse performance</em> action and save.</p>
            ) : !canEnable ? (
              <p className="text-xs text-muted-foreground">Turning this on needs the Edit campaigns, Publish and Manage budgets permissions for the workflow&apos;s scope.</p>
            ) : (
              <>
                <label className="flex items-start gap-2 text-xs">
                  <Checkbox className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} />I authorise this workflow to pause campaigns/ads and decrease budgets on Meta automatically, using my permissions. Editing the workflow turns this off again.
                </label>
                <Button size="sm" variant="destructive" disabled={!ack || busy} onClick={() => set(true)}>
                  {busy ? <LoaderCircle className="animate-spin" /> : null} Allow automatic changes
                </Button>
              </>
            )}
          </>
        )}
        {error ? <Alert variant="error">{error}</Alert> : null}
      </CardContent>
    </Card>
  );
}
