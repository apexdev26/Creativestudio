import Link from "next/link";
import { redirect } from "next/navigation";
import { ChartColumn } from "lucide-react";
import { getPageContext } from "@/server/auth/page";
import { AppError } from "@/server/http/errors";
import { analyticsBreakdown, analyticsFilterSchema, analyticsOverview, filterOptions, DIMENSIONS, type Dimension } from "@/server/modules/analytics/service";
import { SUGGESTED_QUESTIONS } from "@/server/modules/analytics/assistant";
import { Alert, Card, CardContent, EmptyState, Input, PageHeader, Select } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { KpiGrid, BreakdownTable, DailyChart } from "@/components/analytics/analytics-view";
import { AnalyticsAssistant } from "@/components/analytics/assistant";
import { cn, timeAgo } from "@/lib/utils";

export const metadata = { title: "Analytics & Reporting" };

const TABS: { key: Dimension; label: string }[] = [
  { key: "company", label: "Companies" },
  { key: "campaign", label: "Campaigns" },
  { key: "adset", label: "Ad sets" },
  { key: "ad", label: "Ads" },
  { key: "creative", label: "Creatives" },
  { key: "placement", label: "Placements" },
  { key: "objective", label: "Objectives" },
  { key: "week", label: "Weekly" },
  { key: "month", label: "Monthly" },
  { key: "day", label: "Daily" },
];

const FILTER_KEYS = ["days", "from", "to", "companyId", "adAccountId", "campaignId", "objective", "status", "platform", "placement"] as const;

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const page = await getPageContext();
  if (!page.canAnywhere("analytics.view")) redirect("/dashboard?denied=1");
  const sp = await searchParams;
  const rawFilters: Record<string, string> = {};
  for (const k of FILTER_KEYS) if (sp[k]) rawFilters[k] = sp[k]!;
  if (!rawFilters.companyId && page.selectedCompanyId && !sp.all) rawFilters.companyId = page.selectedCompanyId;
  if (!rawFilters.from && !rawFilters.days) rawFilters.days = "30";
  const parsed = analyticsFilterSchema.safeParse(rawFilters);
  const filters = parsed.success ? parsed.data : { days: 30 };
  const tab = (DIMENSIONS as readonly string[]).includes(sp.tab ?? "") && sp.tab !== "total" ? (sp.tab as Dimension) : "campaign";
  const placementFilter = Boolean(filters.platform || filters.placement);
  const effectiveTab: Dimension = placementFilter && (tab === "adset" || tab === "ad" || tab === "creative") ? "campaign" : tab;

  const [options, overview, breakdown] = await Promise.all([
    filterOptions(page.ctx),
    analyticsOverview(page.ctx, filters),
    analyticsBreakdown(page.ctx, { ...filters, by: effectiveTab, limit: 500 }).catch((e) => {
      if (e instanceof AppError && e.code === "bad_request") return null;
      throw e;
    }),
  ]);
  const qs = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...rawFilters, tab: effectiveTab, all: "1", ...patch })) if (v) p.set(k, v);
    return p.toString();
  };
  const exportQs = new URLSearchParams(Object.entries({ ...rawFilters, by: effectiveTab }).filter(([, v]) => v) as [string, string][]).toString();
  const canExport = page.canAnywhere("data.export");
  const noData = overview.freshness.accounts === 0;

  return (
    <>
      <PageHeader
        title="Analytics & Reporting"
        description="Performance from your synced Meta ad accounts, by company, campaign, ad, creative and placement."
        actions={
          canExport ? (
            <div className="flex gap-2">
              <Button asChild variant="outline" size="sm">
                <a href={`/api/analytics/export.csv?${exportQs}`}>Export CSV</a>
              </Button>
              <Button asChild size="sm">
                <a href={`/api/analytics/report.pdf?${new URLSearchParams(Object.entries(rawFilters)).toString()}`}>PDF report</a>
              </Button>
            </div>
          ) : null
        }
      />

      <Card className="mb-4">
        <CardContent className="pt-4">
          <form method="get" action="/analytics" className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <input type="hidden" name="tab" value={effectiveTab} />
            <input type="hidden" name="all" value="1" />
            <Select name="days" defaultValue={rawFilters.from ? "" : (rawFilters.days ?? "30")} aria-label="Date range">
              <option value="7">Last 7 days</option>
              <option value="14">Last 14 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="">Custom (from/to)</option>
            </Select>
            <Input type="date" name="from" defaultValue={rawFilters.from ?? ""} aria-label="From" />
            <Input type="date" name="to" defaultValue={rawFilters.to ?? ""} aria-label="To" />
            <Select name="companyId" defaultValue={rawFilters.companyId ?? ""} aria-label="Company">
              <option value="">All companies</option>
              {options.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select name="adAccountId" defaultValue={rawFilters.adAccountId ?? ""} aria-label="Ad account">
              <option value="">All ad accounts</option>
              {options.adAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
            <Select name="campaignId" defaultValue={rawFilters.campaignId ?? ""} aria-label="Campaign">
              <option value="">All campaigns</option>
              {options.campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select name="objective" defaultValue={rawFilters.objective ?? ""} aria-label="Objective">
              <option value="">Any objective</option>
              {options.objectives.map((o) => (
                <option key={o} value={o}>
                  {o.replace("OUTCOME_", "").toLowerCase()}
                </option>
              ))}
            </Select>
            <Select name="status" defaultValue={rawFilters.status ?? ""} aria-label="Campaign status">
              <option value="">Any status</option>
              <option value="ACTIVE">Active</option>
              <option value="PAUSED">Paused</option>
              <option value="ARCHIVED">Archived</option>
            </Select>
            <Select name="platform" defaultValue={rawFilters.platform ?? ""} aria-label="Platform">
              <option value="">All platforms</option>
              <option value="facebook">Facebook</option>
              <option value="instagram">Instagram</option>
              <option value="audience_network">Audience Network</option>
              <option value="messenger">Messenger</option>
            </Select>
            <Select name="placement" defaultValue={rawFilters.placement ?? ""} aria-label="Placement">
              <option value="">All placements</option>
              {[...new Set(options.placements.map((p) => p.position))].map((p) => (
                <option key={p} value={p}>
                  {p.replace(/_/g, " ")}
                </option>
              ))}
            </Select>
            <Button type="submit" variant="outline" className="lg:col-span-2">
              Apply filters
            </Button>
          </form>
          {!parsed.success ? <p className="mt-2 text-xs text-destructive">Some filters were invalid and were ignored: {parsed.error.issues[0]?.message}</p> : null}
          <p className="mt-2 text-[11px] text-muted-foreground">
            {overview.range.from} → {overview.range.to} ({overview.range.days} days), compared with the previous {overview.range.days} days.{" "}
            {overview.freshness.newest ? `Data last synced ${timeAgo(overview.freshness.newest)}` : "Not synced yet"}
            {overview.freshness.neverSynced ? ` · ${overview.freshness.neverSynced} account(s) never synced` : ""}.
          </p>
        </CardContent>
      </Card>

      {noData ? (
        <EmptyState
          icon={<ChartColumn className="size-6" />}
          title="No ad accounts in your scope yet"
          description="Connect Meta, link ad accounts to companies and sync them to see analytics."
          action={
            <Button asChild size="sm">
              <Link href="/meta-integrations">Meta Integrations</Link>
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 2xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex min-w-0 flex-col gap-4">
            {overview.mixedCurrency ? <Alert variant="info">Your accounts use {overview.currencies.join(" and ")}. Money is shown per currency and never added across currencies.</Alert> : null}
            <KpiGrid totals={JSON.parse(JSON.stringify(overview.totals))} previous={JSON.parse(JSON.stringify(overview.previous))} />
            <Card>
              <CardContent className="pt-5">
                <DailyChart series={JSON.parse(JSON.stringify(overview.series))} currencies={overview.currencies} />
              </CardContent>
            </Card>
            <Card className="min-w-0">
              <nav className="flex gap-1 overflow-x-auto border-b px-3" aria-label="Breakdowns">
                {TABS.map((t) => {
                  const disabled = placementFilter && (t.key === "adset" || t.key === "ad" || t.key === "creative");
                  return disabled ? (
                    <span key={t.key} className="whitespace-nowrap px-3 py-2.5 text-sm text-muted-foreground/50" title="Not available with a platform/placement filter">
                      {t.label}
                    </span>
                  ) : (
                    <Link key={t.key} href={`/analytics?${qs({ tab: t.key })}`} aria-current={effectiveTab === t.key ? "page" : undefined} className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm", effectiveTab === t.key ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>
                      {t.label}
                    </Link>
                  );
                })}
              </nav>
              {breakdown ? <BreakdownTable by={effectiveTab} rows={JSON.parse(JSON.stringify(breakdown.rows))} /> : <p className="p-4 text-sm text-muted-foreground">This breakdown isn&apos;t available for the current filters.</p>}
            </Card>
            <p className="text-[11px] text-muted-foreground">{overview.notes.join(" ")}</p>
          </div>
          <AnalyticsAssistant suggestions={SUGGESTED_QUESTIONS} companyId={rawFilters.companyId ?? null} days={Math.min(90, overview.range.days)} />
        </div>
      )}
    </>
  );
}
