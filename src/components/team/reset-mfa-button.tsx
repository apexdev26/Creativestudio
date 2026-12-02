"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";

/** Admin action for a member who lost their authenticator: clears MFA and signs them out everywhere. */
export function ResetMfaButton({ memberId, name }: { memberId: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Reset two-step verification
        </Button>
      </DialogTrigger>
      <DialogContent title={`Reset two-step verification for ${name}?`} description="Use this only after confirming their identity (for example, they lost their phone).">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Their authenticator app and recovery codes stop working.</li>
          <li>They are signed out on every device.</li>
          <li>If their role requires two-step verification, they must set it up again at next sign-in.</li>
        </ul>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await api(`/api/members/${memberId}/mfa-reset`, { method: "POST" });
                setOpen(false);
                router.refresh();
              } catch (e) {
                setError(e instanceof ApiError ? e.message : "Reset failed.");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <LoaderCircle className="animate-spin" /> : null}
            Reset
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
