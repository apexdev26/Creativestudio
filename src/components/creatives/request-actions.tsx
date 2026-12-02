"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, RotateCcw, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Alert, Field, Select } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";

export function RequestActions({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  async function act(what: "cancel" | "retry") {
    if (what === "cancel" && !confirm("Cancel everything still queued in this request? Running steps finish first.")) return;
    setBusy(true);
    await api(`/api/creative-requests/${id}/${what}`, { method: "POST" }).catch((e) => alert(e instanceof ApiError ? e.message : "Failed"));
    setBusy(false);
    router.refresh();
  }
  return (
    <div className="flex gap-2">
      {status === "queued" || status === "processing" ? (
        <Button variant="outline" onClick={() => act("cancel")} disabled={busy}>
          <X /> Cancel
        </Button>
      ) : null}
      {status === "failed" || status === "partial" || status === "cancelled" ? (
        <Button variant="outline" onClick={() => act("retry")} disabled={busy}>
          <RotateCcw /> Retry failed
        </Button>
      ) : null}
    </div>
  );
}

export interface Approver {
  id: string;
  name: string;
  email: string;
  isApprover: boolean;
}

export function useApprovers(companyId: string, open: boolean) {
  const [list, setList] = React.useState<Approver[] | null>(null);
  React.useEffect(() => {
    if (!open || list) return;
    api<Approver[]>(`/api/companies/${companyId}/approvers`).then(setList, () => setList([]));
  }, [open, companyId, list]);
  return list;
}

export function ApproverSelect({ approvers, value, onChange }: { approvers: Approver[] | null; value: string; onChange: (v: string) => void }) {
  if (approvers === null) return <p className="text-sm text-muted-foreground">Loading approvers…</p>;
  if (!approvers.length) return <Alert variant="warning">Nobody can approve creatives for this company yet. Give a team member the Approver role and assign them to the company.</Alert>;
  return (
    <Field label="Approver" htmlFor="approver">
      <Select id="approver" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {approvers.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name} ({a.email}){a.isApprover ? " · company approver" : ""}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function CompanyBatchSubmit({ requestId, companyId, count }: { requestId: string; companyId: string; count: number }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [approverId, setApproverId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const approvers = useApprovers(companyId, open);
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/creatives/submit-batch", { method: "POST", body: { requestId, companyId, approverId } });
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Send /> Send {count} for approval
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Send for approval" description={`${count} completed creative${count === 1 ? "" : "s"} will be marked pending and the approver notified.`}>
          <ApproverSelect approvers={approvers} value={approverId} onChange={setApproverId} />
          {error ? <Alert variant="error">{error}</Alert> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={busy || !approverId}>
              {busy ? <LoaderCircle className="animate-spin" /> : <Send />} Send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
