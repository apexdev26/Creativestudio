"use client";
import * as React from "react";
import { Checkbox } from "@/components/ui/primitives";
import { api } from "@/lib/api-client";

export function EmailPreference({ initial, available }: { initial: boolean; available: boolean }) {
  const [on, setOn] = React.useState(initial);
  const [saving, setSaving] = React.useState(false);
  return (
    <div className="mb-4 rounded-lg border bg-card p-3 text-sm">
      <label className="flex items-center gap-2">
        <Checkbox
          checked={on}
          disabled={saving}
          onChange={async (e) => {
            const next = e.target.checked;
            setSaving(true);
            try {
              const r = await api<{ emailNotifications: boolean }>("/api/me/notification-preferences", { method: "PATCH", body: { emailNotifications: next } });
              setOn(r.emailNotifications);
            } finally {
              setSaving(false);
            }
          }}
        />
        Email me about review requests, approval decisions and revisions
      </label>
      {!available ? <p className="mt-1 pl-6 text-xs text-muted-foreground">Email delivery isn&apos;t configured on this server yet (an administrator sets EMAIL_DRIVER). Your choice is saved for when it is.</p> : null}
    </div>
  );
}
