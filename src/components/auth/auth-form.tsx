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
 * Shared form for login / setup / accept-invite / MFA. Posts JSON, then navigates on success. When the
 * response says a second factor is needed (`mfa: pending | enroll_required`) it continues to that step.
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
}: {
  title: string;
  description?: string;
  endpoint: string;
  fields: FieldDef[];
  submitLabel: string;
  extra?: Record<string, string>;
  redirectTo?: string;
  footer?: React.ReactNode;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setFieldErrors({});
    const body = { ...Object.fromEntries(new FormData(e.currentTarget).entries()), ...extra };
    try {
      const res = await api<{ mfa?: string } | undefined>(endpoint, { method: "POST", body });
      // Only same-site relative redirects (prevents open redirects via ?next=).
      const safe = safeNextPath(redirectTo);
      const next = encodeURIComponent(safe);
      const target = res?.mfa === "pending" ? `/login/mfa?next=${next}` : res?.mfa === "enroll_required" ? `/mfa-setup?next=${next}` : safe;
      router.replace(target);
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
      </CardContent>
    </Card>
  );
}
