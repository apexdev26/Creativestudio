import Link from "next/link";
import { Download, Target } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { campaignQuerySchema, listCampaigns } from "@/server/modules/meta/queries";
import { listAdAccounts } from "@/server/modules/meta/assets";
import { Badge, Card, EmptyState, Input, PageHeader, Select, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { MetaStatus } from "@/components/meta/meta-action";
import { CAMPAIGN_OBJECTIVES, formatMinor } from "@/lib/validation/meta";
import { formatDate, timeAgo } from "@/lib/utils";

export const metadata = { title: "Campaign Management" };

const money = (v: number | null, c: string | null) => {
  if (v === null) return "—";
  try {
    return v.toLocaleString("en-US", { style: "currency", currency: c ?? "USD" });
  } catch {
    return v.toFixed(2);
  }
};

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const page = await getPageContext();
  const raw = Object.fromEntries(Object.entries(await searchParams).filter(([, v]) => v !== ""));
  if (!raw.companyId && page.selectedCompanyId) raw.companyId = page.selectedCompanyId;
  const parsed = campaignQuerySchema.safeParse(raw);
  const q = parsed.success ? parsed.data : campaignQuerySchema.parse({});
  const [rows, accounts] = await Promise.all([guard(() => listCampaigns(page.ctx, q)), listAdAccounts(page.ctx)]);
  const canExport = page.canAnywhere("data.export");
  const exportHref = `/api/meta/campaigns/export?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))}`;
  const currencies = new Set(rows.map((r) => r.currency));

  return (
    <>
      <PageHeader
        title="Campaign Management"
        description={`${rows.length} campaigns · performance over the last ${q.days} days (from the last sync)`}
        actions={
          canExport ? (
            <Button asChild variant="outline" size="sm">
              <a href={exportHref}>
                <Download /> Export CSV
              </a>
            </Button>
          ) : null
        }
      />
      <form className="mb-4 flex flex-wrap gap-2 [&>*]:min-w-36 [&>*]:flex-1" role="search">
        <Input name="q" defaultValue={q.q} placeholder="Search campaigns" className="min-w-56" />
        <Select name="companyId" defaultValue={q.companyId ?? ""} aria-label="Company">
          <option value="">All companies</option>
          {page.companyOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select name="adAccountId" defaultValue={q.adAccountId ?? ""} aria-label="Ad account">
          <option value="">All ad accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
        <Select name="status" defaultValue={q.status ?? ""} aria-label="Status">
          <option value="">Any status</option>
          <option value="ACTIVE">Active</option>
          <option value="PAUSED">Paused</option>
          <option value="ARCHIVED">Archived</option>
        </Select>
        <Select name="objective" defaultValue={q.objective ?? ""} aria-label="Objective">
          <option value="">Any objective</option>
          {CAMPAIGN_OBJECTIVES.map((o) => (
            <option key={o} value={o}>
              {o.replace("OUTCOME_", "").toLowerCase()}
            </option>
          ))}
        </Select>
        <Select name="days" defaultValue={String(q.days)} aria-label="Date range">
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </Select>
        <Button type="submit" variant="outline" className="!flex-none">
          Filter
        </Button>
      </form>
      {currencies.size > 1 ? <p className="mb-2 text-xs text-muted-foreground">Rows use different currencies; amounts are shown in each ad account&apos;s currency.</p> : null}
      {rows.length === 0 ? (
        <EmptyState
          icon={<Target />}
          title="No campaigns"
          description={accounts.length ? "Sync an ad account to load its campaigns." : "Connect Meta and link ad accounts in Meta Integrations."}
          action={
            <Button asChild size="sm">
              <Link href={accounts.length ? "/meta-ads" : "/meta-integrations"}>{accounts.length ? "Open Meta Ads Manager" : "Open Meta Integrations"}</Link>
            </Button>
          }
        />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Campaign</TH>
                <TH>Company</TH>
                <TH className="hidden lg:table-cell">Ad account</TH>
                <TH className="hidden md:table-cell">Objective</TH>
                <TH>Status</TH>
                <TH className="hidden xl:table-cell">Budget</TH>
                <TH className="text-right">Spend</TH>
                <TH className="hidden text-right md:table-cell">Impr.</TH>
                <TH className="hidden text-right lg:table-cell">Clicks</TH>
                <TH className="hidden text-right lg:table-cell">CTR</TH>
                <TH className="hidden text-right xl:table-cell">CPC</TH>
                <TH className="hidden text-right xl:table-cell">CPM</TH>
                <TH className="text-right">Leads</TH>
                <TH className="hidden text-right md:table-cell">CPL</TH>
                <TH className="hidden xl:table-cell">Dates</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((c) => (
                <TR key={c.id}>
                  <TD>
                    <Link href={`/meta-ads?account=${c.adAccountId}&tab=adsets&campaign=${c.id}`} className="font-medium hover:underline">
                      {c.name}
                    </Link>
                    <p className="font-mono text-[11px] text-muted-foreground">{c.metaCampaignId}</p>
                  </TD>
                  <TD className="text-xs">{c.companyName ?? <Badge variant="outline">unlinked</Badge>}</TD>
                  <TD className="hidden text-xs lg:table-cell">
                    {c.accountName}
                    <p className="font-mono text-[10px] text-muted-foreground">{c.actId}</p>
                  </TD>
                  <TD className="hidden text-xs md:table-cell">{c.objective?.replace("OUTCOME_", "").toLowerCase() ?? "—"}</TD>
                  <TD>
                    <MetaStatus status={c.status} effective={c.effectiveStatus} />
                  </TD>
                  <TD className="hidden text-xs xl:table-cell">{c.dailyBudget ? `${formatMinor(c.dailyBudget, c.currency)}/day` : c.lifetimeBudget ? formatMinor(c.lifetimeBudget, c.currency) : "Ad sets"}</TD>
                  <TD className="text-right tabular-nums">{money(c.perf.spend, c.currency)}</TD>
                  <TD className="hidden text-right tabular-nums md:table-cell">{c.perf.impressions.toLocaleString("en-US")}</TD>
                  <TD className="hidden text-right tabular-nums lg:table-cell">{c.perf.clicks.toLocaleString("en-US")}</TD>
                  <TD className="hidden text-right tabular-nums lg:table-cell">{c.ctr === null ? "—" : `${c.ctr.toFixed(2)}%`}</TD>
                  <TD className="hidden text-right tabular-nums xl:table-cell">{money(c.cpc, c.currency)}</TD>
                  <TD className="hidden text-right tabular-nums xl:table-cell">{money(c.cpm, c.currency)}</TD>
                  <TD className="text-right tabular-nums">{c.perf.leads}</TD>
                  <TD className="hidden text-right tabular-nums md:table-cell">{money(c.cpl, c.currency)}</TD>
                  <TD className="hidden text-xs text-muted-foreground xl:table-cell">
                    {formatDate(c.startTime ?? c.metaCreatedTime)} – {c.stopTime ? formatDate(c.stopTime) : "ongoing"}
                    <p>synced {c.lastSyncedAt ? timeAgo(c.lastSyncedAt) : "never"}</p>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </>
  );
}
