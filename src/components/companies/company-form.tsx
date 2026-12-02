"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle, Checkbox, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { ADVERTISING_OBJECTIVES, AI_PROVIDER_KEYS } from "@/lib/validation/company";

export type CompanyFormValues = Partial<{
  name: string;
  dbaName: string | null;
  website: string | null;
  industry: string | null;
  description: string | null;
  targetAudience: string | null;
  serviceArea: string | null;
  primaryContactName: string | null;
  primaryContactEmail: string | null;
  primaryContactPhone: string | null;
  facebookPageId: string | null;
  instagramAccountId: string | null;
  metaBusinessId: string | null;
  metaAdAccountId: string | null;
  advertisingObjectives: string[];
  preferredAiProvider: string | null;
}>;

const OBJECTIVE_LABELS: Record<string, string> = {
  OUTCOME_AWARENESS: "Awareness",
  OUTCOME_TRAFFIC: "Traffic",
  OUTCOME_ENGAGEMENT: "Engagement",
  OUTCOME_LEADS: "Leads",
  OUTCOME_APP_PROMOTION: "App promotion",
  OUTCOME_SALES: "Sales",
};
const PROVIDER_LABELS: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic (Claude)", gemini: "Google Gemini" };

export function CompanyForm({ companyId, initial, readOnly = false }: { companyId?: string; initial?: CompanyFormValues; readOnly?: boolean }) {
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
    setErrors({});
    setSaved(false);
    const fd = new FormData(e.currentTarget);
    const body: Record<string, unknown> = {};
    for (const [k, val] of fd.entries()) if (k !== "advertisingObjectives") body[k] = String(val);
    body.advertisingObjectives = fd.getAll("advertisingObjectives").map(String);
    if (!body.preferredAiProvider) body.preferredAiProvider = null;
    try {
      const res = await api<{ id: string }>(companyId ? `/api/companies/${companyId}` : "/api/companies", {
        method: companyId ? "PATCH" : "POST",
        body,
      });
      if (companyId) {
        setSaved(true);
        router.refresh();
      } else router.push(`/companies/${res.id}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setErrors(err.fieldErrors);
      } else setError("Network error. Please try again.");
    } finally {
      setPending(false);
    }
  }

  const text = (name: keyof CompanyFormValues, label: string, opts: { type?: string; placeholder?: string; hint?: string; className?: string } = {}) => (
    <Field label={label} htmlFor={name} error={errors[name]} hint={opts.hint} className={opts.className}>
      <Input
        id={name}
        name={name}
        type={opts.type ?? "text"}
        placeholder={opts.placeholder}
        defaultValue={(v[name] as string | null | undefined) ?? ""}
        aria-invalid={!!errors[name]}
        disabled={readOnly}
      />
    </Field>
  );
  const area = (name: keyof CompanyFormValues, label: string, hint?: string) => (
    <Field label={label} htmlFor={name} error={errors[name]} hint={hint} className="sm:col-span-2">
      <Textarea id={name} name={name} defaultValue={(v[name] as string | null | undefined) ?? ""} aria-invalid={!!errors[name]} disabled={readOnly} rows={3} />
    </Field>
  );

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {error ? <Alert variant="error">{error}</Alert> : null}
      {saved ? <Alert variant="success">Changes saved.</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>Company profile</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {text("name", "Company name *")}
          {text("dbaName", "DBA name")}
          {text("website", "Website", { type: "url", placeholder: "https://" })}
          {text("industry", "Industry", { placeholder: "e.g. Home care" })}
          {text("serviceArea", "Location / service area", { className: "sm:col-span-2" })}
          {area("description", "Business description")}
          {area("targetAudience", "Target audience")}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Primary contact</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          {text("primaryContactName", "Name")}
          {text("primaryContactEmail", "Email", { type: "email" })}
          {text("primaryContactPhone", "Phone", { type: "tel" })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Meta identifiers</CardTitle>
          <CardDescription>
            Recorded for reference. Live account connection, verification and syncing are done via Meta OAuth in Meta Integrations (Phase 2).
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {text("metaBusinessId", "Meta Business ID")}
          {text("metaAdAccountId", "Meta Ad Account ID", { placeholder: "act_1234567890" })}
          {text("facebookPageId", "Facebook Page ID")}
          {text("instagramAccountId", "Instagram Account ID")}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Advertising preferences</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <fieldset className="flex flex-col gap-2" disabled={readOnly}>
            <legend className="mb-1 text-xs font-medium">Advertising objectives</legend>
            {ADVERTISING_OBJECTIVES.map((o) => (
              <label key={o} className="flex items-center gap-2 text-sm">
                <Checkbox name="advertisingObjectives" value={o} defaultChecked={v.advertisingObjectives?.includes(o)} /> {OBJECTIVE_LABELS[o]}
              </label>
            ))}
          </fieldset>
          <Field label="Preferred AI provider" htmlFor="preferredAiProvider" hint="Default for this company's creative generation (Phase 3).">
            <Select id="preferredAiProvider" name="preferredAiProvider" defaultValue={v.preferredAiProvider ?? ""} disabled={readOnly}>
              <option value="">Organization default</option>
              {AI_PROVIDER_KEYS.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_LABELS[p]}
                </option>
              ))}
            </Select>
          </Field>
        </CardContent>
      </Card>
      {!readOnly ? (
        <div className="flex justify-end gap-2">
          <Button type="submit" disabled={pending}>
            {pending ? <LoaderCircle className="animate-spin" /> : null}
            {companyId ? "Save changes" : "Create company"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
