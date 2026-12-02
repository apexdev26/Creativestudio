import Link from "next/link";
import { Info } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { listConnections, metaConfig } from "@/server/modules/meta/connections";
import { listAdAccounts, listPagesAndInstagram } from "@/server/modules/meta/assets";
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, PageHeader, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { CompanyLinkSelect, ConnectionsTable, IntegrationCard, SyncAccountButton, SystemTokenDialog } from "@/components/meta/integrations";
import { formatMinor } from "@/lib/validation/meta";
import { timeAgo } from "@/lib/utils";

export const metadata = { title: "Meta Integrations" };

const ACCOUNT_STATUS: Record<number, [string, "success" | "warning" | "destructive" | "outline"]> = {
  1: ["Active", "success"],
  2: ["Disabled", "destructive"],
  3: ["Unsettled", "warning"],
  7: ["Pending risk review", "warning"],
  8: ["Pending settlement", "warning"],
  9: ["In grace period", "warning"],
  100: ["Pending closure", "outline"],
  101: ["Closed", "outline"],
};

export default async function MetaIntegrationsPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string; warning?: string }> }) {
  const sp = await searchParams;
  const page = await getPageContext();
  const cfg = metaConfig();
  const [connections, accounts, assets] = await Promise.all([guard(() => listConnections(page.ctx)), listAdAccounts(page.ctx), listPagesAndInstagram(page.ctx)]);
  const canConnect = page.can("meta.connect");
  const companies = page.companyOptions.map((c) => ({ id: c.id, name: c.name }));

  return (
    <>
      <PageHeader
        title="Meta Integrations"
        description="Connect Meta Business portfolios, ad accounts, Pages and Instagram accounts, and link them to companies."
        actions={
          canConnect ? (
            <>
              <SystemTokenDialog />
              {cfg.oauthConfigured ? (
                <Button asChild size="sm">
                  <a href="/api/meta/oauth/start">Connect with Facebook</a>
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
      {sp.connected ? <Alert variant="success" className="mb-4">Meta account connected. Assets were discovered and matching companies auto-linked.</Alert> : null}
      {sp.warning ? <Alert variant="warning" className="mb-4">{sp.warning}</Alert> : null}
      {sp.error ? <Alert variant="error" className="mb-4">{sp.error}</Alert> : null}

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <IntegrationCard title="Connections" description="Tokens are encrypted at rest and never leave the server.">
          <ConnectionsTable rows={JSON.parse(JSON.stringify(connections))} canConnect={canConnect} oauthConfigured={cfg.oauthConfigured} />
        </IntegrationCard>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Info className="size-4" /> Configuration
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Facebook Login (OAuth)</span>
              {cfg.oauthConfigured ? <Badge variant="success">Configured</Badge> : <Badge variant="warning">Not configured</Badge>}
            </div>
            {!cfg.oauthConfigured ? <p className="text-xs text-muted-foreground">Set {cfg.missing.join(" and ")} in the server environment to enable Facebook Login. System User tokens work without it.</p> : null}
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">API version</span>
              <span className="font-mono text-xs">{cfg.apiVersion}</span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-muted-foreground">OAuth redirect URI</span>
              <code className="break-all text-[11px]">{cfg.redirectUri}</code>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-muted-foreground">Requested permissions</span>
              <span className="text-[11px]">{cfg.scopes.join(", ")}</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Managing accounts you don&apos;t own requires Meta App Review (Advanced Access) and Business Verification. Until then, use the app in Development mode with
              admins/testers of the Meta app.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Ad accounts</CardTitle>
          <CardDescription>Link each ad account to a company. Members only see ad accounts of companies they are assigned to.</CardDescription>
        </CardHeader>
        {accounts.length === 0 ? (
          <CardContent>
            <EmptyState title="No ad accounts discovered" description="Connect Meta and run “Sync assets” to list the ad accounts this connection can access." />
          </CardContent>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Ad account</TH>
                <TH>Company</TH>
                <TH>Status</TH>
                <TH className="hidden md:table-cell">Currency</TH>
                <TH className="hidden lg:table-cell">Lifetime spend</TH>
                <TH className="hidden md:table-cell">Last sync</TH>
                <TH className="text-right">Actions</TH>
              </TR>
            </THead>
            <TBody>
              {accounts.map((a) => {
                const st = a.accountStatus !== null ? ACCOUNT_STATUS[a.accountStatus] : undefined;
                return (
                  <TR key={a.id}>
                    <TD>
                      <Link href={`/meta-ads?account=${a.id}`} className="font-medium hover:underline">
                        {a.name}
                      </Link>
                      <p className="font-mono text-[11px] text-muted-foreground">{a.actId}</p>
                      {a.lastError ? <p className="max-w-xs text-xs text-destructive">{a.lastError}</p> : null}
                    </TD>
                    <TD>{canConnect ? <CompanyLinkSelect assetType="ad_account" assetId={a.id} companyId={a.companyId} companies={companies} /> : (a.companyName ?? "—")}</TD>
                    <TD>
                      <Badge variant={st?.[1] ?? "outline"}>{st?.[0] ?? `Status ${a.accountStatus ?? "?"}`}</Badge>
                      {a.connectionStatus !== "active" ? <p className="mt-0.5 text-[11px] text-destructive">connection {a.connectionStatus}</p> : null}
                    </TD>
                    <TD className="hidden md:table-cell">{a.currency ?? "—"}</TD>
                    <TD className="hidden tabular-nums lg:table-cell">{formatMinor(a.amountSpent, a.currency)}</TD>
                    <TD className="hidden text-xs text-muted-foreground md:table-cell">{a.lastSyncedAt ? timeAgo(a.lastSyncedAt) : "never"}</TD>
                    <TD className="text-right">{a.connectionStatus === "active" ? <SyncAccountButton adAccountId={a.id} label="Sync campaigns" /> : null}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Facebook Pages</CardTitle>
          </CardHeader>
          {assets.pages.length === 0 ? (
            <CardContent>
              <p className="text-xs text-muted-foreground">No pages discovered.</p>
            </CardContent>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Page</TH>
                  <TH>Company</TH>
                </TR>
              </THead>
              <TBody>
                {assets.pages.map((p) => (
                  <TR key={p.id}>
                    <TD>
                      <p className="font-medium">{p.name}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{p.pageId}</p>
                    </TD>
                    <TD>{canConnect ? <CompanyLinkSelect assetType="page" assetId={p.id} companyId={p.companyId} companies={companies} /> : (p.companyName ?? "—")}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Instagram accounts</CardTitle>
          </CardHeader>
          {assets.instagramAccounts.length === 0 ? (
            <CardContent>
              <p className="text-xs text-muted-foreground">No Instagram professional accounts linked to the discovered pages.</p>
            </CardContent>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Account</TH>
                  <TH>Company</TH>
                </TR>
              </THead>
              <TBody>
                {assets.instagramAccounts.map((i) => (
                  <TR key={i.id}>
                    <TD>
                      <p className="font-medium">@{i.username ?? i.igUserId}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{i.igUserId}</p>
                    </TD>
                    <TD>{canConnect ? <CompanyLinkSelect assetType="instagram" assetId={i.id} companyId={i.companyId} companies={companies} /> : (i.companyName ?? "—")}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
