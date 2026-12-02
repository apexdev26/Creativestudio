import Link from "next/link";
import { Database, Plug } from "lucide-react";
import { getPageContext } from "@/server/auth/page";
import { getActivityTrend, getOverview } from "@/server/modules/dashboard/service";
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { MetricCard } from "@/components/dashboard/metric-card";
import { ActivityChart } from "@/components/dashboard/activity-chart";
import { ActivityList } from "@/components/dashboard/activity-list";
import { SpendLeadsChart } from "@/components/dashboard/spend-chart";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Overview" };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const { denied } = await searchParams;
  const page = await getPageContext();
  const filter = { companyId: page.selectedCompanyId ?? undefined };
  const [overview, trend] = await Promise.all([getOverview(page.ctx, filter), getActivityTrend(page.ctx, filter)]);
  const m = overview.metrics;
  const names = new Map(page.companyOptions.map((c) => [c.id, c.name]));
  const selectedName = page.selectedCompanyId ? names.get(page.selectedCompanyId) : null;

  return (
    <>
      <PageHeader
        title="Overview Dashboard"
        description={selectedName ? `Showing ${selectedName}` : overview.scope === "all" ? "Consolidated view across all companies" : "Consolidated view across your assigned companies"}
        actions={
          page.can("companies.manage") ? (
            <Button asChild size="sm">
              <Link href="/companies/new">Add company</Link>
            </Button>
          ) : null
        }
      />
      {denied ? <Alert variant="warning" className="mb-4">You don&apos;t have permission to open that page.</Alert> : null}

      <section aria-label="Key metrics" className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <MetricCard label="Total companies" metric={m.totalCompanies} />
        <MetricCard label="Active companies" metric={m.activeCompanies} />
        <MetricCard label="Team members" metric={m.teamMembers} />
        <MetricCard label="Connected Meta accounts" metric={m.connectedMetaAccounts} />
        <MetricCard label="Total campaigns" metric={m.totalCampaigns} />
        <MetricCard label="Active campaigns" metric={m.activeCampaigns} />
        <MetricCard label="Total spend" metric={m.totalSpend} format="currency" />
        <MetricCard label="Impressions" metric={m.impressions} />
        <MetricCard label="Leads" metric={m.leads} />
        <MetricCard label="Cost per lead" metric={m.costPerLead} format="currency" />
        <MetricCard label="CTR" metric={m.ctr} format="percent" />
        <MetricCard label="Published ads" metric={m.publishedAds} />
        <MetricCard label="Pending approvals" metric={m.pendingApprovals} />
        <MetricCard label="Generated creatives" metric={m.generatedCreatives} />
      </section>
      <p className="mt-2 text-[11px] text-muted-foreground">Advertising metrics cover the last 30 days from synced Meta insights.</p>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Platform activity</CardTitle>
            <CardDescription>Audited actions per day, last 14 days</CardDescription>
          </CardHeader>
          <CardContent>
            <ActivityChart data={trend} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recent activity</CardTitle>
            <CardDescription>Latest changes you can see</CardDescription>
          </CardHeader>
          <CardContent>
            <ActivityList items={overview.recentActivity} companyNames={names} />
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Spend &amp; leads trends</CardTitle>
            <CardDescription>Daily, last 30 days, from synced Meta insights</CardDescription>
          </CardHeader>
          <CardContent>
            {overview.hasInsights && overview.currencies.length <= 1 ? (
              <SpendLeadsChart data={overview.trend} currency={overview.currencies[0]} />
            ) : (
              <EmptyState
                icon={<Plug />}
                title={overview.currencies.length > 1 ? "Ad accounts use different currencies" : "No advertising data yet"}
                description={
                  overview.currencies.length > 1
                    ? "Select a company in the top bar to chart its spend in one currency."
                    : "Connect Meta in Meta Integrations, link ad accounts to companies and run a sync."
                }
              />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Integration health</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2.5">
            {overview.integrations.map((i) => (
              <div key={i.key} className="flex items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2">
                  {i.key === "database" ? <Database className="size-4 text-muted-foreground" /> : <Plug className="size-4 text-muted-foreground" />}
                  {i.name}
                </span>
                {i.status === "healthy" ? (
                  <Badge variant="success">Healthy</Badge>
                ) : i.status === "untested" ? (
                  <Badge variant="warning" title={"note" in i ? i.note : undefined}>
                    Untested
                  </Badge>
                ) : i.status === "degraded" ? (
                  <Badge variant="destructive" title={"note" in i ? i.note : undefined}>
                    Needs attention
                  </Badge>
                ) : (
                  <Badge variant="outline" title={"note" in i ? i.note : undefined}>
                    Not configured
                  </Badge>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
