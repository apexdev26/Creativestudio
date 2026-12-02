"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { KeyRound, LoaderCircle, RefreshCw, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, Field, Input, Select, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime, timeAgo } from "@/lib/utils";

export function SystemTokenDialog() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [token, setToken] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit() {
    setPending(true);
    setError(null);
    try {
      await api("/api/meta/connections", { method: "POST", body: { accessToken: token } });
      setToken("");
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setToken(""); setError(null); } }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <KeyRound /> Add System User token
        </Button>
      </DialogTrigger>
      <DialogContent title="Add a System User token" description="Generate it in Business Settings → Users → System users, assigning the ad accounts and pages this platform should manage.">
        <Alert variant="info">The token is verified with Meta, encrypted at rest and never shown again — only its last 4 characters.</Alert>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <Field label="Access token" htmlFor="sys-token">
          <Input id="sys-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button onClick={submit} disabled={pending || token.trim().length < 20}>
            {pending ? <LoaderCircle className="animate-spin" /> : null} Verify and connect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface ConnectionRow {
  id: string;
  connectionType: string;
  metaUserName: string | null;
  metaUserId: string;
  tokenHint: string | null;
  tokenExpiresAt: string | null;
  expiringSoon: boolean;
  scopes: string[];
  declinedScopes: string[];
  missingScopes: string[];
  status: string;
  lastError: string | null;
  lastSyncedAt: string | null;
}

export function ConnectionsTable({ rows, canConnect, oauthConfigured }: { rows: ConnectionRow[]; canConnect: boolean; oauthConfigured: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState<{ kind: "error" | "success"; text: string } | null>(null);
  async function act(id: string, kind: "sync" | "disconnect") {
    if (kind === "disconnect" && !confirm("Disconnect this Meta connection? Its token will be destroyed; synced history is kept.")) return;
    setBusy(id + kind);
    setMsg(null);
    try {
      if (kind === "sync") {
        const r = await api<{ adAccounts: number; pages: number; autoLinked: number }>(`/api/meta/connections/${id}/sync`, { method: "POST" });
        setMsg({ kind: "success", text: `Found ${r.adAccounts} ad accounts and ${r.pages} pages; ${r.autoLinked} auto-linked to companies.` });
      } else await api(`/api/meta/connections/${id}`, { method: "DELETE" });
      router.refresh();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof ApiError ? e.message : "Failed" });
    } finally {
      setBusy(null);
    }
  }
  if (rows.length === 0) return <EmptyState icon={<Unplug />} title="No Meta connections yet" description="Connect with Facebook Login or add a Business Manager System User token." />;
  return (
    <div className="flex flex-col gap-3">
      {msg ? <Alert variant={msg.kind}>{msg.text}</Alert> : null}
      <Table>
        <THead>
          <TR>
            <TH>Identity</TH>
            <TH>Type</TH>
            <TH>Status</TH>
            <TH className="hidden md:table-cell">Token</TH>
            <TH className="hidden lg:table-cell">Permissions</TH>
            <TH className="hidden md:table-cell">Last sync</TH>
            {canConnect ? <TH className="text-right">Actions</TH> : null}
          </TR>
        </THead>
        <TBody>
          {rows.map((c) => (
            <TR key={c.id}>
              <TD>
                <p className="font-medium">{c.metaUserName ?? "Meta user"}</p>
                <p className="font-mono text-[11px] text-muted-foreground">{c.metaUserId}</p>
                {c.lastError ? <p className="mt-1 max-w-xs text-xs text-destructive">{c.lastError}</p> : null}
              </TD>
              <TD>{c.connectionType === "system_user" ? <Badge variant="secondary">System user</Badge> : <Badge variant="secondary">Facebook Login</Badge>}</TD>
              <TD>
                {c.status === "active" ? <Badge variant={c.expiringSoon ? "warning" : "success"}>{c.expiringSoon ? "expiring soon" : "active"}</Badge> : <Badge variant="destructive">{c.status}</Badge>}
              </TD>
              <TD className="hidden text-xs md:table-cell">
                <span className="font-mono">{c.tokenHint ?? "—"}</span>
                <p className="text-muted-foreground">{c.tokenExpiresAt ? `expires ${formatDateTime(c.tokenExpiresAt)}` : c.status === "revoked" ? "destroyed" : "no expiry"}</p>
              </TD>
              <TD className="hidden lg:table-cell">
                {c.missingScopes.length ? (
                  <span className="text-xs text-destructive" title={c.missingScopes.join(", ")}>
                    Missing: {c.missingScopes.join(", ")}
                  </span>
                ) : (
                  <Badge variant="success">All required granted</Badge>
                )}
              </TD>
              <TD className="hidden text-xs text-muted-foreground md:table-cell">{c.lastSyncedAt ? timeAgo(c.lastSyncedAt) : "never"}</TD>
              {canConnect ? (
                <TD className="whitespace-nowrap text-right">
                  {c.status === "active" ? (
                    <Button variant="ghost" size="sm" onClick={() => act(c.id, "sync")} disabled={!!busy}>
                      {busy === c.id + "sync" ? <LoaderCircle className="animate-spin" /> : <RefreshCw />} Sync assets
                    </Button>
                  ) : c.connectionType === "user" && oauthConfigured ? (
                    <Button variant="ghost" size="sm" asChild>
                      <a href="/api/meta/oauth/start">Reauthorize</a>
                    </Button>
                  ) : null}
                  {c.status !== "revoked" ? (
                    <Button variant="ghost" size="sm" className="text-destructive" onClick={() => act(c.id, "disconnect")} disabled={!!busy}>
                      Disconnect
                    </Button>
                  ) : null}
                </TD>
              ) : null}
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

export function CompanyLinkSelect({
  assetType,
  assetId,
  companyId,
  companies,
  disabled,
}: {
  assetType: "ad_account" | "page" | "instagram";
  assetId: string;
  companyId: string | null;
  companies: { id: string; name: string }[];
  disabled?: boolean;
}) {
  const router = useRouter();
  const [value, setValue] = React.useState(companyId ?? "");
  const [busy, setBusy] = React.useState(false);
  async function change(v: string) {
    setValue(v);
    setBusy(true);
    try {
      await api("/api/meta/assets/link", { method: "POST", body: { assetType, assetId, companyId: v || null } });
      router.refresh();
    } catch (e) {
      alert(e instanceof ApiError ? e.message : "Failed to link");
      setValue(companyId ?? "");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Select value={value} onChange={(e) => change(e.target.value)} disabled={disabled || busy} aria-label="Linked company" className="h-8 min-w-44 text-xs">
      <option value="">Not linked</option>
      {companies.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}

export function SyncAccountButton({ adAccountId, label = "Sync" }: { adAccountId: string; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  async function sync() {
    setBusy(true);
    setNote(null);
    try {
      const r = await api<{ campaigns: number; adSets: number; ads: number; truncated: boolean }>(`/api/meta/accounts/${adAccountId}/sync`, { method: "POST", body: {} });
      setNote(`${r.campaigns} campaigns · ${r.adSets} ad sets · ${r.ads} ads${r.truncated ? " (truncated)" : ""}`);
      router.refresh();
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : "Sync failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      <Button variant="outline" size="sm" onClick={sync} disabled={busy}>
        {busy ? <LoaderCircle className="animate-spin" /> : <RefreshCw />} {label}
      </Button>
      {note ? <span className="max-w-56 text-right text-[11px] text-muted-foreground">{note}</span> : null}
    </span>
  );
}

export function IntegrationCard({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
