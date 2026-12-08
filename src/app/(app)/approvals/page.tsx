import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { CircleCheck, Clock, Inbox } from "lucide-react";
import { LogoImage } from "@/components/ui/logo-image";
import { getPageContext } from "@/server/auth/page";
import { approvalHistory, approvalListQuery, approvalSummary, listApprovals } from "@/server/modules/approvals/service";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, Input, PageHeader, Select } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { APPROVAL_STATUS_LABEL, APPROVAL_VARIANT, CREATIVE_TYPE_INFO } from "@/lib/creative-options";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";

export const metadata = { title: "Creative Approval Center" };

const TABS = [
  { key: "mine", label: "My queue" },
  { key: "pending", label: "Pending" },
  { key: "revision_requested", label: "Revisions requested" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "draft", label: "Not submitted" },
  { key: "history", label: "History" },
] as const;

const EVENT_LABEL: Record<string, string> = {
  submitted: "submitted for approval",
  approved: "approved",
  rejected: "rejected",
  revision_requested: "requested a revision of",
  revision_uploaded: "uploaded a revision of",
  reapproval_required: "changed an approved creative —",
  assignment_removed: "removed a reviewer from",
};

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const page = await getPageContext();
  if (!page.canAnywhere("creatives.view")) redirect("/dashboard?denied=1");
  const sp = await searchParams;
  const tab = z.enum(TABS.map((t) => t.key) as [string, ...string[]]).catch("mine").parse(sp.tab);
  const companyId = z.uuid().optional().catch(undefined).parse(sp.companyId || undefined) ?? (sp.all ? undefined : (page.selectedCompanyId ?? undefined));
  const summary = await approvalSummary(page.ctx);
  const qs = (patch: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ tab, companyId, q: sp.q, all: "1", ...patch })) if (v !== undefined && v !== "") p.set(k, String(v));
    return `/approvals?${p}`;
  };

  return (
    <>
      <PageHeader title="Creative Approval Center" description="Review, approve, reject or request revisions. Every decision is recorded with the exact version reviewed." />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link href={qs({ tab: "mine", companyId: undefined })} className={cn("rounded-xl border bg-card p-4 hover:ring-1 hover:ring-primary", tab === "mine" && !companyId && "ring-1 ring-primary")}>
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Inbox className="size-4" /> Waiting for my review
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{summary.mine}</p>
        </Link>
        {summary.companies.map((c) => (
          <Link key={c.companyId} href={qs({ companyId: c.companyId, tab: tab === "mine" ? "pending" : tab })} className={cn("rounded-xl border bg-card p-4 hover:ring-1 hover:ring-primary", companyId === c.companyId && "ring-1 ring-primary")}>
            <p className="flex items-center gap-2 truncate text-sm font-medium">
              {c.hasLogo ? (
                <LogoImage src={`/api/companies/${c.companyId}/logo`} name={c.companyName} className="size-5 rounded border object-contain" hideOnError />
              ) : null}
              {c.companyName}
            </p>
            <div className="mt-2 flex flex-wrap gap-1 text-[11px]">
              <Badge variant={c.pending ? "warning" : "outline"}>{c.pending} pending</Badge>
              <Badge variant="success">{c.approved} approved</Badge>
              {c.revision ? <Badge variant="warning">{c.revision} revision</Badge> : null}
              {c.rejected ? <Badge variant="destructive">{c.rejected} rejected</Badge> : null}
            </div>
          </Link>
        ))}
      </div>

      <nav className="mb-4 flex gap-1 overflow-x-auto border-b" aria-label="Approval lists">
        {TABS.map((t) => (
          <Link key={t.key} href={qs({ tab: t.key, page: undefined })} aria-current={tab === t.key ? "page" : undefined} className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm", tab === t.key ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {t.label}
          </Link>
        ))}
      </nav>

      <form method="get" action="/approvals" className="mb-4 flex flex-wrap gap-2">
        <input type="hidden" name="tab" value={tab} />
        <input type="hidden" name="all" value="1" />
        <Select name="companyId" defaultValue={companyId ?? ""} aria-label="Company" className="w-56">
          <option value="">All my companies</option>
          {summary.companies.map((c) => (
            <option key={c.companyId} value={c.companyId}>
              {c.companyName}
            </option>
          ))}
        </Select>
        {tab !== "history" ? <Input name="q" defaultValue={sp.q ?? ""} placeholder="Search title or headline" aria-label="Search" className="w-56" /> : null}
        <Button type="submit" variant="outline">
          Apply
        </Button>
      </form>

      {tab === "history" ? <History ctx={page.ctx} companyId={companyId} /> : <List ctx={page.ctx} query={{ ...approvalListQuery.parse({ tab, companyId, q: sp.q || undefined, page: sp.page }) }} qs={qs} />}
    </>
  );
}

async function List({ ctx, query, qs }: { ctx: Parameters<typeof listApprovals>[0]; query: z.infer<typeof approvalListQuery>; qs: (p: Record<string, string | number | undefined>) => string }) {
  const res = await listApprovals(ctx, query);
  if (!res.items.length) {
    return <EmptyState icon={<CircleCheck className="size-6" />} title={query.tab === "mine" ? "Nothing is waiting for your review" : "No creatives here"} description="Creatives sent for approval from the Creative Studio appear here." />;
  }
  const pages = Math.ceil(res.total / res.pageSize);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {res.items.map((i) => (
          <Link key={i.id} href={`/approvals/${i.id}`} className="overflow-hidden rounded-lg border bg-card hover:ring-1 hover:ring-primary">
            <div className="flex aspect-[4/3] items-center justify-center bg-muted">
              {i.thumbnailMediaId ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/media/${i.thumbnailMediaId}/file`} alt={i.title} className="size-full object-contain" loading="lazy" />
              ) : (
                <p className="p-4 text-center text-sm font-medium">{i.headline || i.title}</p>
              )}
            </div>
            <div className="space-y-1.5 p-3">
              <p className="truncate text-sm font-medium">{i.title}</p>
              <p className="truncate text-xs text-muted-foreground">
                {i.companyName} · {CREATIVE_TYPE_INFO[i.creativeType].label} · v{i.versionNo}
                {i.sizes.length ? ` · ${i.sizes.join(", ")}` : ""}
              </p>
              <div className="flex flex-wrap gap-1">
                <Badge variant={APPROVAL_VARIANT[i.approvalStatus]}>{APPROVAL_STATUS_LABEL[i.approvalStatus]}</Badge>
                {i.approvalStatus === "approved" && i.approvedVersionNo ? <Badge variant="outline">v{i.approvedVersionNo} approved</Badge> : null}
              </div>
              {i.reviewers.length ? <p className="truncate text-[11px] text-muted-foreground">Reviewers: {i.reviewers.map((r) => r.name).join(", ")}</p> : null}
              <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <Clock className="size-3" />
                {i.lastEvent ? `${i.lastEvent.actorName} ${EVENT_LABEL[i.lastEvent.event] ?? i.lastEvent.event} · ${timeAgo(i.lastEvent.createdAt)}` : `updated ${timeAgo(i.updatedAt)}`}
              </p>
              {i.dueAt ? (
                i.overdue ? (
                  <p className="text-[11px] font-medium text-destructive">Overdue · was due {formatDateTime(i.dueAt)}</p>
                ) : (
                  <p className="text-[11px] text-amber-700 dark:text-warning">Due {formatDateTime(i.dueAt)}</p>
                )
              ) : null}
            </div>
          </Link>
        ))}
      </div>
      {pages > 1 ? (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          {query.page > 1 ? <Link href={qs({ page: query.page - 1 })}>← Previous</Link> : null}
          <Badge variant="outline">
            Page {query.page} of {pages}
          </Badge>
          {query.page < pages ? <Link href={qs({ page: query.page + 1 })}>Next →</Link> : null}
        </div>
      ) : null}
    </>
  );
}

async function History({ ctx, companyId }: { ctx: Parameters<typeof approvalHistory>[0]; companyId?: string }) {
  const rows = await approvalHistory(ctx, { companyId, limit: 100 });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Approval history</CardTitle>
        <CardDescription>Append-only record of submissions and decisions (the audit log holds the full trail).</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <EmptyState title="No approval activity yet" />
        ) : (
          <ol className="space-y-2 text-sm">
            {rows.map(({ h, title, companyName }) => (
              <li key={h.id} className="flex flex-wrap items-baseline gap-x-2 border-b pb-2 last:border-0">
                <span className="font-medium">{h.actorName}</span>
                <span className="text-muted-foreground">{EVENT_LABEL[h.event] ?? h.event}</span>
                <Link href={`/approvals/${h.variationId}`} className="font-medium hover:underline">
                  {title}
                </Link>
                <span className="text-xs text-muted-foreground">
                  v{h.versionNo} · {companyName} · {formatDateTime(h.createdAt)}
                </span>
                {h.feedback ? <p className="w-full whitespace-pre-line rounded bg-muted/60 px-2 py-1 text-xs">“{h.feedback}”</p> : null}
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
