"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Mail, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Checkbox, Field, Input, Select } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";

type Security = "starttls" | "ssl";
type Delivery = { source: "settings" | "environment" | "none"; label: string; from: string | null };

export interface EmailSettingsView {
  settings: {
    enabled: boolean;
    host: string;
    port: number;
    security: Security;
    username: string;
    fromEmail: string;
    fromName: string;
    replyTo: string;
    updatedAt: string | null;
    lastTest: { ok: boolean; at: string; message: string } | null;
  } | null;
  hasPassword: boolean;
  active: Delivery;
  environment: Delivery;
}

/** Common providers: fills host / port / security (and the fixed username where the provider has one). */
const PRESETS: { name: string; host: string; port: number; security: Security; username?: string; hint: string }[] = [
  { name: "Gmail / Google Workspace", host: "smtp.gmail.com", port: 587, security: "starttls", hint: "Username = your full Gmail address. Password = a Google App Password (needs 2-Step Verification), not your normal password." },
  { name: "Microsoft 365 / Outlook", host: "smtp.office365.com", port: 587, security: "starttls", hint: "Username = the mailbox address. SMTP AUTH must be enabled for the mailbox in the Microsoft 365 admin center." },
  { name: "Zoho Mail", host: "smtp.zoho.com", port: 465, security: "ssl", hint: "Username = your Zoho address; use an app-specific password if 2FA is on. EU accounts: smtp.zoho.eu." },
  { name: "Postmark", host: "smtp.postmarkapp.com", port: 587, security: "starttls", hint: "Username and password = your Postmark Server API Token (Server → API Tokens; not the Account token). The From email must be on a domain or sender signature verified in Postmark." },
  { name: "Resend (SMTP)", host: "smtp.resend.com", port: 465, security: "ssl", username: "resend", hint: "Username = resend. Password = your Resend API key. The sender domain must be verified in Resend." },
  { name: "SendGrid", host: "smtp.sendgrid.net", port: 587, security: "starttls", username: "apikey", hint: "Username = apikey (literally). Password = your SendGrid API key." },
  { name: "Amazon SES", host: "email-smtp.us-east-1.amazonaws.com", port: 587, security: "starttls", hint: "Use your region's endpoint and the SES SMTP credentials (not your AWS keys)." },
];

const empty = (appName: string) => ({ enabled: true, host: "", port: "587", security: "starttls" as Security, username: "", password: "", fromEmail: "", fromName: appName, replyTo: "" });

export function EmailSettingsEditor({ initial, appName, adminEmail }: { initial: EmailSettingsView; appName: string; adminEmail: string }) {
  const router = useRouter();
  const [view, setView] = React.useState(initial);
  const s = view.settings;
  const [form, setForm] = React.useState(() =>
    s ? { enabled: s.enabled, host: s.host, port: String(s.port), security: s.security, username: s.username, password: "", fromEmail: s.fromEmail, fromName: s.fromName, replyTo: s.replyTo } : empty(appName),
  );
  const [hint, setHint] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"save" | "test" | "remove" | null>(null);
  const [msg, setMsg] = React.useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const body = () => ({ ...form, port: Number(form.port) });

  async function run(kind: "save" | "test" | "remove", fn: () => Promise<string>) {
    setBusy(kind);
    setMsg(null);
    setFieldErrors({});
    try {
      setMsg({ kind: "success", text: await fn() });
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError) {
        setMsg({ kind: "error", text: e.message });
        setFieldErrors(e.fieldErrors);
      } else setMsg({ kind: "error", text: "Network error. Please try again." });
    } finally {
      setBusy(null);
    }
  }

  const save = () =>
    run("save", async () => {
      const v = await api<EmailSettingsView>("/api/settings/email", { method: "PUT", body: body() });
      setView(v);
      set({ password: "" });
      return v.settings?.enabled ? "SMTP settings saved and switched on. Send a test email to check them." : "SMTP settings saved (switched off).";
    });

  const test = () =>
    run("test", async () => {
      const r = await api<{ ok: boolean; message: string }>("/api/settings/email/test", { method: "POST", body: body() });
      return r.message;
    });

  const remove = () => {
    if (!window.confirm("Remove the saved SMTP settings and password? Email will then use the server's environment variables (if any).")) return;
    void run("remove", async () => {
      const v = await api<EmailSettingsView>("/api/settings/email", { method: "DELETE" });
      setView(v);
      setForm(empty(appName));
      return "SMTP settings removed.";
    });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1 rounded-md border bg-muted/40 px-3 py-2 text-sm">
        <span className="flex flex-wrap items-center gap-2">
          <Mail className="size-4 text-muted-foreground" />
          <span className="text-muted-foreground">Emails are currently sent with:</span>
          <Badge variant={view.active.source === "none" ? "warning" : view.active.source === "settings" ? "success" : "secondary"}>
            {view.active.source === "settings" ? "SMTP from Settings" : view.active.source === "environment" ? "Server environment" : "Not set up"}
          </Badge>
        </span>
        <span className="text-xs text-muted-foreground">
          {view.active.label}
          {view.active.from ? ` · from ${view.active.from}` : ""}
        </span>
        {view.active.source === "settings" && view.environment.source !== "none" ? (
          <span className="text-xs text-muted-foreground">If you switch these settings off, the server environment is used: {view.environment.label}.</span>
        ) : null}
      </div>

      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {msg ? <Alert variant={msg.kind}>{msg.text}</Alert> : null}

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium">Quick setup</span>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <Button
                key={p.name}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  set({ host: p.host, port: String(p.port), security: p.security, ...(p.username ? { username: p.username } : {}) });
                  setHint(p.hint);
                }}
              >
                {p.name}
              </Button>
            ))}
          </div>
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        </div>

        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px_160px]">
          <Field label="SMTP server (host)" htmlFor="smtp-host" error={fieldErrors.host}>
            <Input id="smtp-host" value={form.host} placeholder="smtp.yourprovider.com" autoComplete="off" onChange={(e) => set({ host: e.target.value })} />
          </Field>
          <Field label="Port" htmlFor="smtp-port" error={fieldErrors.port}>
            <Input id="smtp-port" inputMode="numeric" value={form.port} onChange={(e) => set({ port: e.target.value.replace(/\D/g, "").slice(0, 5) })} />
          </Field>
          <Field label="Encryption" htmlFor="smtp-security" error={fieldErrors.security}>
            <Select
              id="smtp-security"
              value={form.security}
              onChange={(e) => {
                const security = e.target.value as Security;
                set({ security, port: security === "ssl" && form.port === "587" ? "465" : security === "starttls" && form.port === "465" ? "587" : form.port });
              }}
            >
              <option value="starttls">STARTTLS (587)</option>
              <option value="ssl">SSL/TLS (465)</option>
            </Select>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" htmlFor="smtp-user" error={fieldErrors.username} hint="Usually your full email address.">
            <Input id="smtp-user" value={form.username} autoComplete="off" onChange={(e) => set({ username: e.target.value })} />
          </Field>
          <Field
            label="Password"
            htmlFor="smtp-pass"
            error={fieldErrors.password}
            hint={view.hasPassword ? "A password is saved (encrypted). Leave blank to keep it." : "Stored encrypted; never shown again."}
          >
            <Input
              id="smtp-pass"
              type="password"
              value={form.password}
              placeholder={view.hasPassword ? "•••••••• (saved)" : ""}
              autoComplete="new-password"
              onChange={(e) => set({ password: e.target.value })}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="From email" htmlFor="smtp-from" error={fieldErrors.fromEmail} hint="Must be allowed to send through this server.">
            <Input id="smtp-from" type="email" value={form.fromEmail} placeholder="no-reply@yourdomain.com" onChange={(e) => set({ fromEmail: e.target.value })} />
          </Field>
          <Field label="From name" htmlFor="smtp-from-name" error={fieldErrors.fromName}>
            <Input id="smtp-from-name" value={form.fromName} maxLength={80} onChange={(e) => set({ fromName: e.target.value })} />
          </Field>
          <Field label="Reply-to (optional)" htmlFor="smtp-reply" error={fieldErrors.replyTo}>
            <Input id="smtp-reply" type="email" value={form.replyTo} placeholder="support@yourdomain.com" onChange={(e) => set({ replyTo: e.target.value })} />
          </Field>
        </div>

        <label className="flex items-start gap-2 text-sm">
          <Checkbox className="mt-0.5" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          <span>
            <span className="font-medium">Use these SMTP settings for all emails</span>
            <span className="block text-xs text-muted-foreground">Invitations, password resets, email changes and notifications. When off, the server&apos;s environment variables (e.g. on Vercel) are used instead.</span>
          </span>
        </label>

        {s?.lastTest ? (
          <p className={`text-xs ${s.lastTest.ok ? "text-success" : "text-destructive"}`}>
            Last test {new Date(s.lastTest.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}: {s.lastTest.message}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy !== null}>
            {busy === "save" ? <LoaderCircle className="animate-spin" /> : null}
            Save settings
          </Button>
          <Button type="button" variant="outline" disabled={busy !== null || !form.host || !form.fromEmail} onClick={() => void test()}>
            {busy === "test" ? <LoaderCircle className="animate-spin" /> : <Send />}
            Send test email to {adminEmail}
          </Button>
          {s ? (
            <Button type="button" variant="ghost" className="text-destructive" disabled={busy !== null} onClick={remove}>
              {busy === "remove" ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
              Remove
            </Button>
          ) : null}
        </div>
      </form>
    </div>
  );
}
