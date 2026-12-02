"use client";
import * as React from "react";
import Link from "next/link";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";

function useSubmit() {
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
      } else setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, fieldErrors, run };
}

export function ForgotPasswordForm({ emailConfigured }: { emailConfigured: boolean }) {
  const [sent, setSent] = React.useState(false);
  const s = useSubmit();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Reset your password</CardTitle>
        <CardDescription className="text-sm">Enter your account email and we&apos;ll send a link to choose a new password.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!emailConfigured ? (
          <Alert variant="warning">Email isn&apos;t configured for this installation, so reset links can&apos;t be sent. Ask an administrator to reset your access.</Alert>
        ) : null}
        {sent ? (
          <Alert variant="success">If an active account uses that email, a reset link is on its way. It expires in 60 minutes.</Alert>
        ) : (
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              const email = String(new FormData(e.currentTarget).get("email") ?? "");
              void s.run(async () => {
                await api("/api/auth/password-reset/request", { method: "POST", body: { email } });
                setSent(true);
              });
            }}
          >
            {s.error ? <Alert variant="error">{s.error}</Alert> : null}
            <Field label="Email" htmlFor="email" error={s.fieldErrors.email}>
              <Input id="email" name="email" type="email" autoComplete="email" required />
            </Field>
            <Button type="submit" disabled={s.busy || !emailConfigured}>
              {s.busy ? <LoaderCircle className="animate-spin" /> : null}
              Send reset link
            </Button>
          </form>
        )}
        <Link href="/login" className="text-center text-xs text-muted-foreground hover:text-foreground hover:underline">
          Back to sign in
        </Link>
      </CardContent>
    </Card>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const s = useSubmit();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Choose a new password</CardTitle>
        <CardDescription className="text-sm">You&apos;ll be signed out everywhere and can then sign in with the new password.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!token ? <Alert variant="error">This reset link is incomplete. Open the link from the email again.</Alert> : null}
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const password = String(fd.get("password") ?? "");
            if (password !== String(fd.get("confirm") ?? "")) {
              void s.run(async () => {
                throw new ApiError(422, "validation_failed", "The passwords don't match.", { fieldErrors: { confirm: ["Doesn't match"] } });
              });
              return;
            }
            void s.run(async () => {
              await api("/api/auth/password-reset/confirm", { method: "POST", body: { token, password } });
              window.location.href = "/login?reset=1";
            });
          }}
        >
          {s.error ? <Alert variant="error">{s.error}</Alert> : null}
          <Field label="New password" htmlFor="password" error={s.fieldErrors.password} hint="At least 12 characters with letters and numbers.">
            <Input id="password" name="password" type="password" autoComplete="new-password" required />
          </Field>
          <Field label="Repeat new password" htmlFor="confirm" error={s.fieldErrors.confirm}>
            <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
          </Field>
          <Button type="submit" disabled={s.busy || !token}>
            {s.busy ? <LoaderCircle className="animate-spin" /> : null}
            Set new password
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
