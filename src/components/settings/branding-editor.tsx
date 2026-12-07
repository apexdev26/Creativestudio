"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ImageUp, LoaderCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Field, Input } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { copyrightLine, DEFAULT_BRANDING, type Branding } from "@/lib/branding";

/** Super Administrator editor for app name, company name, copyright line and logo. */
export function BrandingEditor({ initial }: { initial: Branding }) {
  const router = useRouter();
  const [form, setForm] = React.useState({ appName: initial.appName, companyName: initial.companyName, copyrightText: initial.copyrightText });
  const [logoUrl, setLogoUrl] = React.useState(initial.logoUrl);
  const [hasCustomLogo, setHasCustomLogo] = React.useState(initial.hasCustomLogo);
  const [busy, setBusy] = React.useState<"save" | "logo" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [saved, setSaved] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  async function run(kind: "save" | "logo", fn: () => Promise<void>, ok: string) {
    setBusy(kind);
    setError(null);
    setFieldErrors({});
    setSaved(null);
    try {
      await fn();
      setSaved(ok);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        setFieldErrors(e.fieldErrors);
      } else setError("Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const applyResult = (b: Branding) => {
    setLogoUrl(b.logoUrl);
    setHasCustomLogo(b.hasCustomLogo);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void run("save", async () => applyResult(await api<Branding>("/api/settings/branding", { method: "PUT", body: form })), "Branding saved.");
        }}
      >
        {error ? <Alert variant="error">{error}</Alert> : null}
        {saved ? <Alert variant="success">{saved}</Alert> : null}
        <Field label="Web application name" htmlFor="appName" error={fieldErrors.appName} hint="Shown in the header, browser tab, sign-in page, emails, PDF reports and authenticator apps.">
          <Input id="appName" value={form.appName} maxLength={60} onChange={(e) => setForm({ ...form, appName: e.target.value })} required />
        </Field>
        <Field label="Company name" htmlFor="companyName" error={fieldErrors.companyName} hint="Used in the copyright line.">
          <Input id="companyName" value={form.companyName} maxLength={80} onChange={(e) => setForm({ ...form, companyName: e.target.value })} required />
        </Field>
        <Field label="Copyright text" htmlFor="copyrightText" error={fieldErrors.copyrightText} hint="Shown after “© year Company.” in the footer. Leave empty for just the © line.">
          <Input id="copyrightText" value={form.copyrightText} maxLength={200} onChange={(e) => setForm({ ...form, copyrightText: e.target.value })} />
        </Field>
        <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
          <span className="text-muted-foreground">Footer preview: </span>
          {copyrightLine({ companyName: form.companyName || DEFAULT_BRANDING.companyName, copyrightText: form.copyrightText }, initial.year)}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy !== null}>
            {busy === "save" ? <LoaderCircle className="animate-spin" /> : null}
            Save branding
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy !== null}
            onClick={() => setForm({ appName: DEFAULT_BRANDING.appName, companyName: DEFAULT_BRANDING.companyName, copyrightText: DEFAULT_BRANDING.copyrightText })}
          >
            Fill in defaults
          </Button>
        </div>
      </form>

      <div className="flex flex-col items-start gap-3">
        <p className="text-sm font-medium">Logo</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl} alt="Current logo" width={120} height={120} className="size-30 rounded-xl border object-cover" />
        <p className="text-xs text-muted-foreground">Square PNG, JPEG or WebP, up to 2 MB. It is resized to at most 512 × 512 and used on the sign-in page, header and browser tab.</p>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            const fd = new FormData();
            fd.append("file", file);
            void run("logo", async () => applyResult(await api<Branding>("/api/settings/branding/logo", { method: "POST", body: fd })), "Logo updated.");
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
            {busy === "logo" ? <LoaderCircle className="animate-spin" /> : <ImageUp />}
            Upload new logo
          </Button>
          {hasCustomLogo ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={() => void run("logo", async () => applyResult(await api<Branding>("/api/settings/branding/logo", { method: "DELETE" })), "Default logo restored.")}
            >
              <RotateCcw /> Use default logo
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
