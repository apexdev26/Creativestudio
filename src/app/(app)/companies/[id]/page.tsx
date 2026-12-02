import Link from "next/link";
import { ArrowLeft, ExternalLink, Plug } from "lucide-react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getPageContext, guard } from "@/server/auth/page";
import { getCompany } from "@/server/modules/companies/service";
import { getCompanyDashboard } from "@/server/modules/dashboard/service";
import { listAssignableMembers, listMembers } from "@/server/modules/members/service";
import { listRoles } from "@/server/modules/rbac/roles";
import { Avatar, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState } from "@/components/ui/primitives";
import { CompanyForm } from "@/components/companies/company-form";
import { BrandForm } from "@/components/companies/brand-form";
import { CompanyDangerZone, LogoUploader } from "@/components/companies/company-actions";
import { CompanyMembers } from "@/components/companies/company-members";
import { MetricCard } from "@/components/dashboard/metric-card";
import { ActivityList } from "@/components/dashboard/activity-list";
import { SpendLeadsChart } from "@/components/dashboard/spend-chart";
import { listAdAccounts, listPagesAndInstagram } from "@/server/modules/meta/assets";
import { cn, timeAgo } from "@/lib/utils";

async function MetaTab({ ctx, companyId, company }: { ctx: Parameters<typeof listAdAccounts>[0]; companyId: string; company: Awaited<ReturnType<typeof getCompany>> }) {
  const [accounts, assets] = await Promise.all([listAdAccounts(ctx, { companyId }).catch(() => []), listPagesAndInstagram(ctx, { companyId })]);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Linked Meta assets</CardTitle>
          <CardDescription>Linked in Meta Integrations. Campaign data comes from these ad accounts.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {accounts.length === 0 && assets.pages.length === 0 ? (
            <EmptyState icon={<Plug />} title="No Meta assets linked" description="Connect Meta in Meta Integrations and link an ad account and Page to this company." />
          ) : null}
          {accounts.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-2 rounded-md border p-3">
              <div>
                <Link href={`/meta-ads?account=${a.id}`} className="font-medium hover:underline">
                  {a.name}
                </Link>
                <p className="font-mono text-[11px] text-muted-foreground">
                  {a.actId} · {a.currency ?? "—"}
                </p>
              </div>
              <span className="text-xs text-muted-foreground">{a.lastSyncedAt ? `synced ${timeAgo(a.lastSyncedAt)}` : "not synced"}</span>
            </div>
          ))}
          {assets.pages.map((p) => (
            <div key={p.id} className="rounded-md border p-3">
              <p className="font-medium">{p.name}</p>
              <p className="text-[11px] text-muted-foreground">Facebook Page · {p.pageId}</p>
            </div>
          ))}
          {assets.instagramAccounts.map((i) => (
            <div key={i.id} className="rounded-md border p-3">
              <p className="font-medium">@{i.username ?? i.igUserId}</p>
              <p className="text-[11px] text-muted-foreground">Instagram · {i.igUserId}</p>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Recorded identifiers</CardTitle>
          <CardDescription>From the company profile. Matching assets are auto-linked when discovered.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {[
              ["Meta Business ID", company.metaBusinessId],
              ["Meta Ad Account ID", company.metaAdAccountId],
              ["Facebook Page ID", company.facebookPageId],
              ["Instagram Account ID", company.instagramAccountId],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md border p-3">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="mt-0.5 font-mono text-sm">{v ?? "—"}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}

const TABS = [
  { key: "overview", label: "Dashboard" },
  { key: "profile", label: "Profile" },
  { key: "brand", label: "Brand" },
  { key: "members", label: "Members" },
  { key: "meta", label: "Meta" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const METRIC_LABELS: Record<string, string> = {
  totalCampaigns: "Total campaigns",
  activeCampaigns: "Active campaigns",
  pausedCampaigns: "Paused campaigns",
  totalSpend: "Total spend",
  impressions: "Impressions",
  reach: "Reach",
  clicks: "Clicks",
  ctr: "CTR",
  cpc: "CPC",
  cpm: "CPM",
  leads: "Leads",
  costPerLead: "Cost per lead",
  conversions: "Conversions",
};

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return { title: "Company" };
  const page = await getPageContext();
  return { title: page.companyOptions.find((c) => c.id === id)?.name ?? "Company" };
}

export default async function CompanyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { tab: rawTab } = await searchParams;
  const tab: Tab = TABS.some((t) => t.key === rawTab) ? (rawTab as Tab) : "overview";
  const page = await getPageContext();
  const company = await guard(() => getCompany(page.ctx, id));
  const canManage = page.can("companies.manage", id);
  const canManageMembers = page.can("members.manage");

  return (
    <>
      <Link href="/companies" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Companies
      </Link>
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Avatar name={company.name} src={company.logoUrl} color={company.brand?.primaryColor} className="size-12 text-base" />
          <div>
            <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
              {company.name}
              {company.status === "active" ? <Badge variant="success">Active</Badge> : <Badge variant="outline">Inactive</Badge>}
              {company.isDemo ? <Badge variant="warning">DEMO</Badge> : null}
            </h1>
            <p className="text-sm text-muted-foreground">
              {[company.industry, company.serviceArea].filter(Boolean).join(" · ") || "No industry set"}
              {company.website ? (
                <>
                  {" · "}
                  <a href={company.website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-0.5 hover:underline">
                    {company.website.replace(/^https?:\/\//, "")} <ExternalLink className="size-3" />
                  </a>
                </>
              ) : null}
            </p>
          </div>
        </div>
      </div>
      <nav className="mb-5 flex gap-1 overflow-x-auto border-b" aria-label="Company sections">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/companies/${id}?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm text-muted-foreground hover:text-foreground",
              tab === t.key ? "border-primary font-medium text-foreground" : "border-transparent",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "overview" ? <OverviewTab ctx={page.ctx} companyId={id} companyNames={new Map(page.companyOptions.map((c) => [c.id, c.name]))} /> : null}
      {tab === "profile" ? (
        <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
          <CompanyForm companyId={id} initial={company} readOnly={!canManage} />
          <div className="flex flex-col gap-4">
            {canManage ? <LogoUploader companyId={id} name={company.name} logoUrl={company.logoUrl} color={company.brand?.primaryColor} /> : null}
            {canManage ? <CompanyDangerZone companyId={id} name={company.name} status={company.status} /> : null}
          </div>
        </div>
      ) : null}
      {tab === "brand" ? <BrandForm companyId={id} initial={company.brand} readOnly={!canManage} /> : null}
      {tab === "members" ? <MembersTab ctx={page.ctx} companyId={id} canManage={canManageMembers} /> : null}
      {tab === "meta" ? <MetaTab ctx={page.ctx} companyId={id} company={company} /> : null}
    </>
  );
}

async function OverviewTab({ ctx, companyId, companyNames }: { ctx: Parameters<typeof getCompanyDashboard>[0]; companyId: string; companyNames: Map<string, string> }) {
  const d = await getCompanyDashboard(ctx, companyId);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <MetricCard label="Team members" metric={d.teamMembers} />
        <MetricCard label="Pending approvals" metric={d.pendingApprovals} />
        {Object.entries(d.metrics).map(([k, m]) => (
          <MetricCard key={k} label={METRIC_LABELS[k] ?? k} metric={m} format={["totalSpend", "cpc", "cpm", "costPerLead"].includes(k) ? "currency" : k === "ctr" ? "percent" : "number"} />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Spend &amp; leads (last 30 days)</CardTitle>
          </CardHeader>
          <CardContent>
            {d.hasInsights ? (
              <SpendLeadsChart data={d.trend} currency={d.metrics.totalSpend.available ? d.metrics.totalSpend.currency : undefined} />
            ) : (
              <EmptyState icon={<Plug />} title="No performance data yet" description="Link this company's ad account in Meta Integrations and run a sync." />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recent activity</CardTitle>
          </CardHeader>
          <CardContent>
            <ActivityList items={d.recentActivity} companyNames={companyNames} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

async function MembersTab({ ctx, companyId, canManage }: { ctx: Parameters<typeof listMembers>[0]; companyId: string; canManage: boolean }) {
  const [members, candidates, roles] = await Promise.all([
    listMembers(ctx, { companyId }),
    canManage ? listAssignableMembers(ctx) : Promise.resolve([]),
    canManage ? listRoles(ctx) : Promise.resolve([]),
  ]);
  const rows = members.map((m) => {
    const c = m.companies.find((x) => x.id === companyId);
    return { userId: m.id, name: m.name, email: m.email, status: m.status, isApprover: c?.isApprover ?? false, companyRoles: c?.roles ?? [] };
  });
  return (
    <CompanyMembers
      companyId={companyId}
      members={rows}
      candidates={candidates}
      roles={roles.map((r) => ({ id: r.id, key: r.key, name: r.name, isSystem: r.isSystem }))}
      canManage={canManage}
    />
  );
}
