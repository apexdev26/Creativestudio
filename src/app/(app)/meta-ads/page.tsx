import Link from "next/link";
import { Megaphone } from "lucide-react";
import { z } from "zod";
import { getPageContext, guard } from "@/server/auth/page";
import { listAdAccounts, listPagesAndInstagram } from "@/server/modules/meta/assets";
import { listAdSets, listAds, listCampaigns } from "@/server/modules/meta/queries";
import { can } from "@/server/modules/rbac/access";
import { Alert, Badge, Card, EmptyState, PageHeader, Select } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { SyncAccountButton } from "@/components/meta/integrations";
import { AdSetTable, AdTable, CampaignTable } from "@/components/meta/object-tables";
import { CreateAdDialog, CreateAdSetDialog, CreateCampaignDialog } from "@/components/meta/create-forms";
import { cn, timeAgo } from "@/lib/utils";

export const metadata = { title: "Meta Ads Manager" };

const query = z.object({
  account: z.uuid().optional().catch(undefined),
  tab: z.enum(["campaigns", "adsets", "ads"]).catch("campaigns").default("campaigns"),
  campaign: z.uuid().optional().catch(undefined),
  adset: z.uuid().optional().catch(undefined),
});

function summarizeTargeting(t: Record<string, unknown> | null) {
  if (!t) return "—";
  const geo = (t.geo_locations as { countries?: string[] } | undefined)?.countries?.join(", ");
  const age = t.age_min || t.age_max ? `${t.age_min ?? 18}–${t.age_max ?? 65}` : null;
  const g = Array.isArray(t.genders) && t.genders.length === 1 ? (t.genders[0] === 1 ? "men" : "women") : null;
  const placements = Array.isArray(t.publisher_platforms) ? (t.publisher_platforms as string[]).join("+") : "Advantage+ placements";
  return [geo, age, g, placements].filter(Boolean).join(" · ");
}

export default async function MetaAdsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const page = await getPageContext();
  const q = query.parse(await searchParams);
  const accounts = await guard(() => listAdAccounts(page.ctx, { companyId: page.selectedCompanyId ?? undefined }));
  const account = accounts.find((a) => a.id === q.account) ?? accounts[0];

  if (!account) {
    return (
      <>
        <PageHeader title="Meta Ads Manager" description="Campaigns, ad sets and ads for your connected ad accounts." />
        <EmptyState
          icon={<Megaphone />}
          title={page.selectedCompanyId ? "No ad account linked to this company" : "No ad accounts available"}
          description="Connect Meta and link ad accounts to companies in Meta Integrations."
          action={
            <Button asChild size="sm">
              <Link href="/meta-integrations">Open Meta Integrations</Link>
            </Button>
          }
        />
      </>
    );
  }

  const cid = account.companyId ?? undefined;
  const perms = {
    canEdit: can(page.access, "campaigns.edit", cid),
    canPublish: can(page.access, "campaigns.publish", cid),
    canBudget: can(page.access, "budgets.manage", cid),
    canCreate: can(page.access, "campaigns.create", cid),
  };
  const [campaignRows, adSetRows, adRows, assets] = await Promise.all([
    listCampaigns(page.ctx, { adAccountId: account.id }),
    listAdSets(page.ctx, account.id, q.campaign),
    listAds(page.ctx, account.id, q.adset),
    listPagesAndInstagram(page.ctx, { companyId: cid }),
  ]);
  const ser = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const tabHref = (tab: string) => `/meta-ads?account=${account.id}&tab=${tab}`;
  const connectionOk = account.connectionStatus === "active";

  return (
    <>
      <PageHeader
        title="Meta Ads Manager"
        description={`${account.name} · ${account.actId}${account.companyName ? ` · ${account.companyName}` : " · not linked to a company"}`}
        actions={
          <>
            <form className="flex">
              <input type="hidden" name="tab" value={q.tab} />
              <Select name="account" defaultValue={account.id} aria-label="Ad account" className="h-8 w-60 text-xs">
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.companyName ?? "unlinked"})
                  </option>
                ))}
              </Select>
              <Button type="submit" variant="outline" size="sm" className="ml-1">
                Go
              </Button>
            </form>
            {connectionOk ? <SyncAccountButton adAccountId={account.id} label="Sync now" /> : null}
          </>
        }
      />
      {!connectionOk ? (
        <Alert variant="error" className="mb-4">
          The Meta connection for this ad account is {account.connectionStatus}. <Link className="underline" href="/meta-integrations">Reauthorize it</Link> to sync or make changes. Showing last synced data.
        </Alert>
      ) : null}
      <p className="mb-3 text-xs text-muted-foreground">
        Last synced {account.lastSyncedAt ? timeAgo(account.lastSyncedAt) : "never"} · Data shown is the local mirror; changes are sent to Meta first. New objects are always created paused.
      </p>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <nav className="flex gap-1 border-b" aria-label="Level">
          {(["campaigns", "adsets", "ads"] as const).map((t) => (
            <Link key={t} href={tabHref(t)} className={cn("-mb-px border-b-2 px-3 py-2 text-sm", q.tab === t ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {t === "campaigns" ? `Campaigns (${campaignRows.length})` : t === "adsets" ? `Ad sets (${adSetRows.length})` : `Ads (${adRows.length})`}
            </Link>
          ))}
        </nav>
        {perms.canCreate && connectionOk ? (
          <div className="flex gap-2">
            <CreateCampaignDialog adAccountId={account.id} currency={account.currency} canBudget={perms.canBudget} />
            <CreateAdSetDialog
              currency={account.currency}
              defaultCampaignId={q.campaign}
              campaigns={campaignRows.filter((c) => c.status !== "ARCHIVED").map((c) => ({ id: c.id, name: c.name, hasBudget: !!(c.dailyBudget || c.lifetimeBudget), special: c.specialAdCategories.length > 0 }))}
              pages={assets.pages.map((p) => ({ id: p.id, name: p.name }))}
            />
            <CreateAdDialog
              defaultAdSetId={q.adset}
              adSets={adSetRows.map((s) => ({ id: s.id, name: s.name }))}
              pages={assets.pages.map((p) => ({ id: p.id, name: p.name }))}
              instagramAccounts={assets.instagramAccounts.map((i) => ({ id: i.id, username: i.username }))}
            />
          </div>
        ) : null}
      </div>
      {q.campaign || q.adset ? (
        <p className="mb-2 text-xs">
          <Badge variant="secondary">Filtered</Badge>{" "}
          <Link href={tabHref(q.tab)} className="text-primary hover:underline">
            Clear filter
          </Link>
        </p>
      ) : null}

      <Card>
        {q.tab === "campaigns" ? (
          <CampaignTable
            accountId={account.id}
            perms={perms}
            rows={ser(
              campaignRows.map((c) => ({
                id: c.id,
                name: c.name,
                metaCampaignId: c.metaCampaignId,
                objective: c.objective,
                status: c.status,
                effectiveStatus: c.effectiveStatus,
                dailyBudget: c.dailyBudget,
                lifetimeBudget: c.lifetimeBudget,
                currency: c.currency,
                spend: c.perf.spend,
                impressions: c.perf.impressions,
                clicks: c.perf.clicks,
                leads: c.perf.leads,
                ctr: c.ctr,
                cpl: c.cpl,
                lastSyncedAt: c.lastSyncedAt ? c.lastSyncedAt.toISOString() : null,
              })),
            )}
          />
        ) : null}
        {q.tab === "adsets" ? (
          <AdSetTable
            accountId={account.id}
            currency={account.currency}
            perms={perms}
            rows={adSetRows.map((s) => ({
              id: s.id,
              name: s.name,
              metaAdSetId: s.metaAdSetId,
              campaignName: s.campaignName,
              status: s.status,
              effectiveStatus: s.effectiveStatus,
              dailyBudget: s.dailyBudget,
              lifetimeBudget: s.lifetimeBudget,
              optimizationGoal: s.optimizationGoal,
              bidStrategy: s.bidStrategy,
              targetingSummary: summarizeTargeting(s.targeting),
            }))}
          />
        ) : null}
        {q.tab === "ads" ? (
          <AdTable
            perms={perms}
            rows={adRows.map((a) => ({
              id: a.id,
              name: a.name,
              metaAdId: a.metaAdId,
              adSetName: a.adSetName,
              status: a.status,
              effectiveStatus: a.effectiveStatus,
              metaCreativeId: a.metaCreativeId,
              publishedAt: a.publishedAt?.toISOString() ?? null,
              lastSyncedAt: a.lastSyncedAt?.toISOString() ?? null,
            }))}
          />
        ) : null}
      </Card>
    </>
  );
}
