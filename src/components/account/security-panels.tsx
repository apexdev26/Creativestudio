"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Field, Input, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime, timeAgo } from "@/lib/utils";

type SessionRow = { id: string; createdAt: string; lastSeenAt: string; ipAddress: string | null; userAgent: string | null; current: boolean };

function useAction() {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        setFieldErrors(e.fieldErrors);
      } else setError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, fieldErrors, run };
}

export function ChangePasswordForm() {
  const a = useAction();
  const [ok, setOk] = React.useState(false);
  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fd = new FormData(form);
        setOk(false);
        void a.run(async () => {
          await api("/api/me/password", { method: "POST", body: { currentPassword: fd.get("currentPassword"), newPassword: fd.get("newPassword") } });
          form.reset();
          setOk(true);
        });
      }}
    >
      {a.error ? <Alert variant="error">{a.error}</Alert> : null}
      {ok ? <Alert variant="success">Password changed. Other sessions were signed out.</Alert> : null}
      <Field label="Current password" htmlFor="currentPassword" error={a.fieldErrors.currentPassword}>
        <Input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required />
      </Field>
      <Field label="New password" htmlFor="newPassword" error={a.fieldErrors.newPassword} hint="At least 12 characters with letters and numbers.">
        <Input id="newPassword" name="newPassword" type="password" autoComplete="new-password" required />
      </Field>
      <Button type="submit" disabled={a.busy} className="self-start">
        {a.busy ? <LoaderCircle className="animate-spin" /> : null}
        Change password
      </Button>
    </form>
  );
}

function describeAgent(ua: string | null) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

export function SessionsPanel({ sessions }: { sessions: SessionRow[] }) {
  const router = useRouter();
  const a = useAction();
  const others = sessions.filter((s) => !s.current).length;
  return (
    <>
      {a.error ? (
        <div className="px-4 pb-2">
          <Alert variant="error">{a.error}</Alert>
        </div>
      ) : null}
      <Table>
        <THead>
          <TR>
            <TH>Device</TH>
            <TH className="hidden sm:table-cell">IP address</TH>
            <TH>Last active</TH>
            <TH className="text-right">
              {others ? (
                <Button size="sm" variant="outline" disabled={a.busy} onClick={() => a.run(async () => (await api("/api/me/sessions/revoke-others", { method: "POST" }), router.refresh()))}>
                  Sign out others
                </Button>
              ) : null}
            </TH>
          </TR>
        </THead>
        <TBody>
          {sessions.map((s) => (
            <TR key={s.id}>
              <TD>
                <span className="flex items-center gap-2">
                  <Monitor className="size-4 text-muted-foreground" /> {describeAgent(s.userAgent)} {s.current ? <Badge variant="success">This device</Badge> : null}
                </span>
                <span className="text-xs text-muted-foreground">Signed in {formatDateTime(s.createdAt)}</span>
              </TD>
              <TD className="hidden font-mono text-xs sm:table-cell">{s.ipAddress ?? "—"}</TD>
              <TD className="text-xs">{timeAgo(s.lastSeenAt)}</TD>
              <TD className="text-right">
                {!s.current ? (
                  <Button size="sm" variant="ghost" disabled={a.busy} onClick={() => a.run(async () => (await api(`/api/me/sessions/${s.id}`, { method: "DELETE" }), router.refresh()))}>
                    Sign out
                  </Button>
                ) : null}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </>
  );
}
