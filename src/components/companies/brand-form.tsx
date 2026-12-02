"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";

type Brand = Partial<Record<"primaryColor" | "secondaryColor" | "accentColor" | "fonts" | "toneOfVoice" | "guidelines" | "disclaimers" | "complianceRules" | "doNotUse", string | null>>;

function ColorField({ name, label, value, error, disabled }: { name: string; label: string; value?: string | null; error?: string; disabled?: boolean }) {
  const [c, setC] = React.useState(value ?? "");
  const valid = /^#[0-9A-Fa-f]{6}$/.test(c);
  return (
    <Field label={label} htmlFor={name} error={error}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={valid ? c : "#000000"}
          onChange={(e) => setC(e.target.value.toUpperCase())}
          disabled={disabled}
          className="h-9 w-10 cursor-pointer rounded border bg-card p-0.5"
        />
        <Input id={name} name={name} value={c} onChange={(e) => setC(e.target.value)} placeholder="#RRGGBB" maxLength={7} aria-invalid={!!error} disabled={disabled} />
      </div>
    </Field>
  );
}

export function BrandForm({ companyId, initial, readOnly }: { companyId: string; initial: Brand | null; readOnly?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const v = initial ?? {};

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setSaved(false);
    setErrors({});
    try {
      await api(`/api/companies/${companyId}/brand`, { method: "PUT", body: Object.fromEntries(new FormData(e.currentTarget).entries()) });
      setSaved(true);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setErrors(err.fieldErrors);
      } else setError("Network error");
    } finally {
      setPending(false);
    }
  }

  const area = (name: keyof Brand, label: string, hint?: string) => (
    <Field label={label} htmlFor={name} error={errors[name]} hint={hint}>
      <Textarea id={name} name={name} defaultValue={v[name] ?? ""} rows={4} disabled={readOnly} />
    </Field>
  );

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {error ? <Alert variant="error">{error}</Alert> : null}
      {saved ? <Alert variant="success">Brand guidelines saved.</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>Brand identity</CardTitle>
          <CardDescription>Used by the AI Creative Studio to produce on-brand creatives for this company.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <ColorField name="primaryColor" label="Primary color" value={v.primaryColor} error={errors.primaryColor} disabled={readOnly} />
          <ColorField name="secondaryColor" label="Secondary color" value={v.secondaryColor} error={errors.secondaryColor} disabled={readOnly} />
          <ColorField name="accentColor" label="Accent color" value={v.accentColor} error={errors.accentColor} disabled={readOnly} />
          <Field label="Fonts" htmlFor="fonts" className="sm:col-span-3">
            <Input id="fonts" name="fonts" defaultValue={v.fonts ?? ""} placeholder="e.g. Montserrat (headlines), Open Sans (body)" disabled={readOnly} />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Guidelines &amp; compliance</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          {area("toneOfVoice", "Tone of voice")}
          {area("guidelines", "Brand guidelines")}
          {area("disclaimers", "Advertising disclaimers", "Appended or checked on creatives for this company.")}
          {area("complianceRules", "Compliance rules", "Company-specific rules for the compliance checker (Phase 4).")}
          {area("doNotUse", "Do not use", "Words, claims or imagery to avoid.")}
        </CardContent>
      </Card>
      {!readOnly ? (
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? <LoaderCircle className="animate-spin" /> : null}
            Save brand
          </Button>
        </div>
      ) : null}
    </form>
  );
}
