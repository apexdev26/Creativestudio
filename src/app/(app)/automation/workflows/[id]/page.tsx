import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { uuidParam } from "@/server/http/route";
import { getWorkflow } from "@/server/modules/automation/service";
import { Badge, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { WorkflowEditor } from "@/components/automation/workflow-editor";
import { SpendControl, RunNowButton } from "@/components/automation/workflow-controls";
import { RUN_VARIANT, describeTrigger } from "@/lib/automation-catalog";
import { timeAgo } from "@/lib/utils";

export const metadata = { title: "Workflow" };

export default async function WorkflowPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await getPageContext();
  const id = uuidParam.safeParse((await params).id);
  if (!id.success) notFound();
  const data = await guard(() => getWorkflow(page.ctx, id.data));
  const w = data.workflow;
  const companies = page.companyOptions.filter((c) => page.can("automation.manage", c.id)).map((c) => ({ id: c.id, name: c.name }));
  const hasAutoApply = w.actions.some((a) => a.type === "analyze_performance" && ((a.params.autoApply as { pause?: boolean; budgetDecrease?: boolean } | undefined)?.pause || (a.params.autoApply as { budgetDecrease?: boolean } | undefined)?.budgetDecrease));
  return (
    <>
      <Link href="/automation" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Automation
      </Link>
      <PageHeader title={w.name} description={`${describeTrigger(w.trigger)} · runs as ${data.ownerName ?? "—"}`} actions={<RunNowButton id={w.id} disabled={!w.isEnabled} />} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <WorkflowEditor key={w.updatedAt.toISOString()} id={w.id} initial={JSON.parse(JSON.stringify({ name: w.name, description: w.description, companyId: w.companyId, templateKey: w.templateKey, trigger: w.trigger, actions: w.actions, isEnabled: w.isEnabled }))} companies={companies} orgWide={page.can("automation.manage")} />
        <div className="flex flex-col gap-4">
          <SpendControl id={w.id} enabled={w.allowsSpendChanges} enabledBy={data.spendEnabledByName} enabledAt={w.spendEnabledAt ? w.spendEnabledAt.toISOString() : null} canEnable={data.canEnableSpend} hasAutoApply={hasAutoApply} />
          <Card>
            <CardHeader>
              <CardTitle>Recent runs</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              {data.runs.length === 0 ? <p className="text-xs text-muted-foreground">No runs yet.</p> : null}
              {data.runs.map((r) => (
                <Link key={r.id} href={`/automation/runs/${r.id}`} className="flex items-center justify-between gap-2 rounded px-1 py-1 hover:bg-accent">
                  <span className="text-xs">
                    {r.triggerType} · {timeAgo(r.createdAt)}
                  </span>
                  <Badge variant={RUN_VARIANT[r.status]}>{r.status}</Badge>
                </Link>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
