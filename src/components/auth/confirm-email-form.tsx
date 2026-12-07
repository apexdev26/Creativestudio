"use client";
import * as React from "react";
import Link from "next/link";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";

/** Confirms a sign-in email change. Needs a click (not automatic on page load) so email link scanners can't use the link up. */
export function ConfirmEmailForm({ token }: { token: string }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Confirm your new sign-in email</CardTitle>
        <CardDescription className="text-sm">After confirming, use the new address to sign in.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!token ? <Alert variant="error">This link is incomplete. Open the link from the email again.</Alert> : null}
        {error ? <Alert variant="error">{error}</Alert> : null}
        {done ? (
          <>
            <Alert variant="success">Done — your sign-in email is now {done}.</Alert>
            <Button asChild>
              <Link href="/login">Go to sign in</Link>
            </Button>
          </>
        ) : (
          <Button
            disabled={busy || !token}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const r = await api<{ email: string }>("/api/auth/confirm-email", { method: "POST", body: { token } });
                setDone(r.email);
              } catch (e) {
                setError(e instanceof ApiError ? e.message : "Network error. Please try again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <LoaderCircle className="animate-spin" /> : null}
            Confirm new email
          </Button>
        )}
      </CardContent>
    </Card>
  );
}