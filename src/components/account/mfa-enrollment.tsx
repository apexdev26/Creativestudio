"use client";
import * as React from "react";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Field, Input } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { useBranding } from "@/components/branding/branding";

type Setup = { secret: string; otpauthUrl: string; qrDataUrl: string };

/** Recovery codes shown exactly once, with copy / download. */
export function RecoveryCodes({ codes, onDone, doneLabel = "I've saved them" }: { codes: string[]; onDone: () => void; doneLabel?: string }) {
  const { appName } = useBranding();
  const text = `${appName} recovery codes (each works once)\n\n${codes.join("\n")}\n`;
  const href = `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`;
  const [copied, setCopied] = React.useState(false);
  return (
    <div className="flex flex-col gap-3">
      <Alert variant="warning">Save these recovery codes somewhere safe. Each one signs you in once if you lose your phone. They won&apos;t be shown again.</Alert>
      <ul className="grid grid-cols-2 gap-1 rounded-md border bg-muted/40 p-3 font-mono text-sm" aria-label="Recovery codes">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={async () => {
            await navigator.clipboard?.writeText(codes.join("\n")).catch(() => undefined);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href={href} download="recovery-codes.txt">
            Download .txt
          </a>
        </Button>
        <Button type="button" size="sm" onClick={onDone}>
          {doneLabel}
        </Button>
      </div>
    </div>
  );
}

/** Authenticator-app enrolment: QR + manual key → confirm with a code → recovery codes. */
export function MfaEnrollment({ onEnrolled }: { onEnrolled: () => void }) {
  const [setup, setSetup] = React.useState<Setup | null>(null);
  const [codes, setCodes] = React.useState<string[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      setSetup(await api<Setup>("/api/me/mfa/setup", { method: "POST" }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not start setup.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const code = String(new FormData(e.currentTarget).get("code") ?? "");
    try {
      const res = await api<{ recoveryCodes: string[] }>("/api/me/mfa/confirm", { method: "POST", body: { code } });
      setCodes(res.recoveryCodes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not verify the code.");
    } finally {
      setBusy(false);
    }
  }

  if (codes) return <RecoveryCodes codes={codes} onDone={onEnrolled} doneLabel="I've saved them — continue" />;

  if (!setup) {
    return (
      <div className="flex flex-col gap-3">
        {error ? <Alert variant="error">{error}</Alert> : null}
        <p className="text-sm text-muted-foreground">
          Use an authenticator app such as Google Authenticator, Microsoft Authenticator, 1Password or Authy. After setup you&apos;ll enter a 6-digit code from the app each time you sign in.
        </p>
        <Button type="button" onClick={start} disabled={busy} className="self-start">
          {busy ? <LoaderCircle className="animate-spin" /> : <ShieldCheck />}
          Set up authenticator app
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={confirm} className="flex flex-col gap-4" noValidate>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>Scan this QR code with your authenticator app.</li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qrDataUrl} alt="QR code for your authenticator app" width={176} height={176} className="rounded-md border bg-white p-1" />
        <div className="min-w-0 text-xs text-muted-foreground">
          <p>Can&apos;t scan? Enter this key manually:</p>
          <code className="mt-1 block break-all rounded bg-muted px-2 py-1 font-mono text-sm text-foreground" data-testid="mfa-secret">
            {setup.secret.replace(/(.{4})/g, "$1 ").trim()}
          </code>
        </div>
      </div>
      <Field label="Code from the app" htmlFor="mfa-code">
        <Input id="mfa-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required />
      </Field>
      <Button type="submit" disabled={busy} className="self-start">
        {busy ? <LoaderCircle className="animate-spin" /> : null}
        Turn on two-step verification
      </Button>
    </form>
  );
}
