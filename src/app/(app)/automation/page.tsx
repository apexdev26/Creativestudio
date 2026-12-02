import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Plus, Workflow } from "lucide-react";
import { getPageContext } from "@/server/auth/page";
import { listRecommendations, listRuns, listWorkflows } from "@/server/modules/automation/service";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, PageHeader, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { WorkflowToggle } from "@/components/automation/workflow-toggle";
import { RecommendationsTable } from "@/components/automation/recommendations";
import { RUN_VARIANT, TEMPLATES, describeTrigger } from "@/lib/automation-catalog";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";

export const metadata = { title: "Automation" };

export default async function AutomationPage({ searchParams }: { searchParams: Promise<{ tab?: string; status?: string }> }) {
  const page = await getPageContext();
  const manager = page.canAnywhere("automation.manage");
  if (!manager && !page.canAnywhere("campaigns.view")) redirect("/dashboard?denied=1");
  const sp = await searchParams;
  const tabs = [...(manager ? (["workflows", "runs"] as const) : []), "recommendations" as const];
  const tab = z.enum(["workflows", "runs", "recommendations"]).catch(tabs[0]!).parse(sp.tab);
  const active = (tabs as readonly string[]).includes(tab) ? tab : tabs[0]!;

  return (
    <>
      <PageHeader
        title="Automation"
        description="Workflows that react to events or run on a schedule — approvals, ad drafts, reports and performance recommendations. Nothing spends money unless you explicitly allow it."
        actions={
          manager ? (
            <Button asChild size="sm">
              <Link href="/automation/workflows/new">
                <Plus /> New workflow
              </Link>
            </Button>
          ) : null
        }
      />
      <nav className="mb-4 flex gap-1 border-b" aria-label="Automation sections">
        {tabs.map((t) => (
          <Link key={t} href={`/automation?tab=${t}`} aria-current={active === t ? "page" : undefined} className={cn("-mb-px border-b-2 px-3 py-2 text-sm capitalize", active === t ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {t}
          </Link>
        ))}
      </nav>
      {active === "workflows" ? <Workflows ctx={page.ctx} /> : null}
      {active === "runs" ? <Runs ctx={page.ctx} /> : null}
      {active === "recommendations" ? <Recs ctx={page.ctx} status={sp.status} /> : null}
    </>
  );
}

async function Workflows({ ctx }: { ctx: Parameters<typeof listWorkflows>[0] }) {
  const wfs = await listWorkflows(ctx);
  return (
    <div className="space-y-6">
      {wfs.length === 0 ? (
        <EmptyState icon={<Workflow className="size-6" />} title="No workflows yet" description="Start from one of the templates below." />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Workflow</TH>
                <TH>Trigger</TH>
                <TH>Scope</TH>
                <TH>Last run</TH>
                <TH>Next run</TH>
                <TH className="text-right">Enabled</TH>
              </TR>
            </THead>
            <TBody>
              {wfs.map((w) => (
                <TR key={w.id}>
                  <TD>
                    <Link href={`/automation/workflows/${w.id}`} className="font-medium hover:underline">
                      {w.name}
                    </Link>
                    <p className="text-[11px] text-muted-foreground">
                      {w.actions.length} action{w.actions.length === 1 ? "" : "s"} · owner {w.ownerName ?? "—"}
                      {w.allowsSpendChanges ? " · " : ""}
                      {w.allowsSpendChanges ? <span className="text-amber-700 dark:text-warning">automatic changes ON</span> : null}
                    </p>
                  </TD>
                  <TD className="text-xs">{describeTrigger(w.trigger)}</TD>
                  <TD className="text-xs">{w.companyName ?? "All companies"}</TD>
                  <TD>{w.lastStatus ? <Badge variant={RUN_VARIANT[w.lastStatus as keyof typeof RUN_VARIANT] ?? "secondary"}>{w.lastStatus}</Badge> : <span className="text-xs text-muted-foreground">never</span>}</TD>
                  <TD className="text-xs text-muted-foreground">{w.nextRunAt ? formatDateTime(w.nextRunAt) : "—"}</TD>
                  <TD className="text-right">
                    <WorkflowToggle id={w.id} enabled={w.isEnabled} />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      <div>
        <h2 className="mb-2 text-sm font-semibold">Templates (requirements workflows A–E)</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {TEMPLATES.map((t) => (
            <Card key={t.key}>
              <CardHeader>
                <CardTitle className="text-sm">{t.name}</CardTitle>
                <CardDescription>{t.description}</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="mb-2 text-[11px] text-muted-foreground">{describeTrigger(t.workflow.trigger as Parameters<typeof describeTrigger>[0])}</p>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/automation/workflows/new?template=${t.key}`}>Use template</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

async function Runs({ ctx }: { ctx: Parameters<typeof listRuns>[0] }) {
  const runs = await listRuns(ctx, { limit: 100 });
  if (!runs.length) return <EmptyState title="No runs yet" description="Runs appear when an event fires, a schedule is due, or you click Run now." />;
  return (
    <Card>
      <Table>
        <THead>
          <TR>
            <TH>Workflow</TH>
            <TH>Trigger</TH>
            <TH>Status</TH>
            <TH>Steps</TH>
            <TH>When</TH>
          </TR>
        </THead>
        <TBody>
          {runs.map((r) => (
            <TR key={r.id}>
              <TD>
                <Link href={`/automation/runs/${r.id}`} className="font-medium hover:underline">
                  {r.workflowName}
                </Link>
                {r.error ? <p className="max-w-md truncate text-[11px] text-destructive">{r.error}</p> : null}
              </TD>
              <TD className="text-xs">{r.triggerType === "event" ? String(r.triggerPayload.event ?? "event") : r.triggerType}</TD>
              <TD>
                <Badge variant={RUN_VARIANT[r.status]}>{r.status}</Badge>
              </TD>
              <TD className="text-xs">{r.steps.map((s) => (s.status === "succeeded" ? "✓" : s.status === "failed" ? "✕" : "–")).join(" ")}</TD>
              <TD className="text-xs text-muted-foreground">{timeAgo(r.createdAt)}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}

async function Recs({ ctx, status }: { ctx: Parameters<typeof listRecommendations>[0]; status?: string }) {
  const s = z.enum(["open", "applied", "dismissed", "expired", "failed"]).catch("open").parse(status);
  const rows = await listRecommendations(ctx, { status: s });
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <div>
          <CardTitle>Performance recommendations</CardTitle>
          <CardDescription>From scheduled analysis (rules and optional AI review). Applying goes through Meta with the usual permission checks; budget changes ask for spend confirmation.</CardDescription>
        </div>
        <div className="flex gap-1 text-xs">
          {(["open", "applied", "dismissed", "failed", "expired"] as const).map((x) => (
            <Link key={x} href={`/automation?tab=recommendations&status=${x}`} className={cn("rounded-full border px-2.5 py-1 capitalize", s === x ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent")}>
              {x}
            </Link>
          ))}
        </div>
      </CardHeader>
      <RecommendationsTable rows={JSON.parse(JSON.stringify(rows))} />
    </Card>
  );
}
