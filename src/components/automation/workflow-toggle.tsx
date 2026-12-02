"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api-client";

export function WorkflowToggle({ id, enabled }: { id: string; enabled: boolean }) {
  const router = useRouter();
  const [on, setOn] = React.useState(enabled);
  const [busy, setBusy] = React.useState(false);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={on ? "Disable workflow" : "Enable workflow"}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await api(`/api/automation/workflows/${id}/enable`, { method: "POST", body: { enabled: !on } });
          setOn(!on);
          router.refresh();
        } catch (e) {
          alert(e instanceof ApiError ? e.message : "Failed");
        } finally {
          setBusy(false);
        }
      }}
      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-50 ${on ? "bg-primary" : "bg-muted-foreground/30"}`}
    >
      <span className={`inline-block size-4 rounded-full bg-white shadow transition-transform ${on ? "translate-x-4" : "translate-x-0.5"}`} />
    </button>
  );
}
