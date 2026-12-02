"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { safeNextPath } from "@/lib/safe-redirect";

type FieldDef = { name: string; label: string; type?: string; autoComplete?: string; hint?: string; defaultValue?: string; readOnly?: boolean; inputMode?: "numeric" | "text" };

/**
 * Shared form for login / setup / accept-invite / sign-up. Posts JSON, then navigates on success — or, when
 * `successMessage` is set, shows that message in place of the form instead of navigating.
 */
export function AuthForm({
  title,
  description,
  endpoint,
  fields,
  submitLabel,
  extra,
  redirectTo = "/dashboard",
  footer,
  successMessage,
}: {
  title: string;
  description?: string;
  endpoint: string;
  fields: FieldDef[];
  submitLabel: string;
  extra?: Record<string, string>;
  redirectTo?: string;
  footer?: React.ReactNode;
  successMessage?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [done, setDone] = React.useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setFieldErrors({});
    const body = { ...Object.fromEntries(new FormData(e.currentTarget).entries()), ...extra };
    try {
      await api(endpoint, { method: "POST", body });
      if (successMessage) {
        setDone(true);
        setPending(false);
        return;
      }
      // Only same-site relative redirects (prevents open redirects via ?next=).
      const safe = safeNextPath(redirectTo);
      router.replace(safe);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setFieldErrors(err.fieldErrors);
      } else setError("Network error. Please try again.");
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        {description ? <CardDescription className="text-sm">{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        {done ? (
          <div className="flex flex-col gap-4">
            <Alert variant="success">{successMessage}</Alert>
            {footer}
          </div>
        ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          {error ? <Alert variant="error">{error}</Alert> : null}
          {fields.map((f) => (
            <Field key={f.name} label={f.label} htmlFor={f.name} error={fieldErrors[f.name]} hint={f.hint}>
              <Input
                id={f.name}
                name={f.name}
                type={f.type ?? "text"}
                autoComplete={f.autoComplete}
                inputMode={f.inputMode}
                defaultValue={f.defaultValue}
                readOnly={f.readOnly}
                aria-invalid={!!fieldErrors[f.name]}
                required
              />
            </Field>
          ))}
          <Button type="submit" disabled={pending} className="mt-1">
            {pending ? <LoaderCircle className="animate-spin" /> : null}
            {submitLabel}
          </Button>
          {footer}
        </form>
        )}
      </CardContent>
    </Card>
  );
}
