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

type Profile = { name: string; email: string; pendingEmail: string | null; pendingExpiresAt: string | null; emailDelivery: boolean };

/** Display name + sign-in email (email change needs the current password). */
export function ProfilePanel({ profile }: { profile: Profile }) {
  const router = useRouter();
  const nameAction = useAction();
  const emailAction = useAction();
  const [name, setName] = React.useState(profile.name);
  const [nameSaved, setNameSaved] = React.useState(false);
  const [editingEmail, setEditingEmail] = React.useState(false);
  const [emailMsg, setEmailMsg] = React.useState<string | null>(null);

  return (
    <div className="flex flex-col gap-5">
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setNameSaved(false);
          void nameAction.run(async () => {
            await api("/api/me/profile", { method: "PATCH", body: { name } });
            setNameSaved(true);
            router.refresh();
          });
        }}
      >
        {nameAction.error ? <Alert variant="error">{nameAction.error}</Alert> : null}
        {nameSaved ? <Alert variant="success">Name updated.</Alert> : null}
        <Field label="Display name" htmlFor="profile-name" error={nameAction.fieldErrors.name}>
          <Input id="profile-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
        </Field>
        <Button type="submit" size="sm" disabled={nameAction.busy || !name.trim() || name.trim() === profile.name} className="self-start">
          {nameAction.busy ? <LoaderCircle className="animate-spin" /> : null}
          Save name
        </Button>
      </form>

      <div className="flex flex-col gap-3 border-t pt-4">
        <p className="text-sm">
          <span className="text-muted-foreground">Sign-in email:</span> <span className="font-medium">{profile.email}</span>
        </p>
        {emailMsg ? <Alert variant="success">{emailMsg}</Alert> : null}
        {profile.pendingEmail ? (
          <Alert variant="info">
            Waiting for confirmation of <strong>{profile.pendingEmail}</strong> — open the link we emailed to that address (valid until {formatDateTime(profile.pendingExpiresAt)}).{" "}
            <button
              type="button"
              className="underline"
              onClick={() => void emailAction.run(async () => (await api("/api/me/email", { method: "DELETE" }), setEmailMsg("Pending change cancelled."), router.refresh()))}
            >
              Cancel it
            </button>
          </Alert>
        ) : null}
        {!editingEmail ? (
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setEditingEmail(true)}>
            Change sign-in email
          </Button>
        ) : (
          <form
            className="flex flex-col gap-3"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fd = new FormData(form);
              setEmailMsg(null);
              void emailAction.run(async () => {
                const r = await api<{ status: "changed" | "verification_sent"; email?: string; pendingEmail?: string }>("/api/me/email", {
                  method: "POST",
                  body: { newEmail: fd.get("newEmail"), currentPassword: fd.get("currentPassword") },
                });
                setEmailMsg(r.status === "changed" ? `Your sign-in email is now ${r.email}. Use it next time you sign in.` : `We sent a confirmation link to ${r.pendingEmail}. The change happens when you open it.`);
                setEditingEmail(false);
                form.reset();
                router.refresh();
              });
            }}
          >
            {emailAction.error ? <Alert variant="error">{emailAction.error}</Alert> : null}
            {!profile.emailDelivery ? (
              <Alert variant="warning">Email isn&apos;t configured on this server, so the new address can&apos;t be verified — it applies immediately. Double-check it for typos.</Alert>
            ) : null}
            <Field label="New email" htmlFor="newEmail" error={emailAction.fieldErrors.newEmail}>
              <Input id="newEmail" name="newEmail" type="email" autoComplete="email" required />
            </Field>
            <Field label="Current password" htmlFor="email-current-password" error={emailAction.fieldErrors.currentPassword}>
              <Input id="email-current-password" name="currentPassword" type="password" autoComplete="current-password" required />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={emailAction.busy}>
                {emailAction.busy ? <LoaderCircle className="animate-spin" /> : null}
                {profile.emailDelivery ? "Send confirmation link" : "Change email"}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditingEmail(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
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
