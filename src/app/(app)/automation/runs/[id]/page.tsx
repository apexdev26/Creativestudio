import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { uuidParam } from "@/server/http/route";
import { getRun } from "@/server/modules/automation/service";
import { Alert, Badge, Card, CardContent, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { AutoRefresh } from "@/components/creatives/auto-refresh";
import { RecommendationsTable } from "@/components/automation/recommendations";
import { ACTION_INFO, RUN_VARIANT, type ActionType } from "@/lib/automation-catalog";
import { formatDateTime } from "@/lib/utils";

export const metadata = { title: "Automation run" };

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await getPageContext();
  const id = uuidParam.safeParse((await params).id);
  if (!id.success) notFound();
  const data = await guard(() => getRun(page.ctx, id.data));
  const r = data.run;
  const active = r.status === "queued" || r.status === "running";
  return (
    <>
      <Link href={data.canManage ? `/automation/workflows/${r.workflowId}` : "/automation?tab=recommendations"} className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> {data.canManage ? data.workflowName : "Automation"}
      </Link>
      <PageHeader title={`Run: ${data.workflowName}`} description={`${r.triggerType}${r.triggerPayload.event ? ` · ${String(r.triggerPayload.event)}` : ""} · ${formatDateTime(r.createdAt)}`} />
      {active ? <AutoRefresh intervalMs={3000} /> : null}
      <div className="mb-4 flex items-center gap-2">
        <Badge variant={RUN_VARIANT[r.status]}>{r.status}</Badge>
        {r.finishedAt ? <span className="text-xs text-muted-foreground">finished {formatDateTime(r.finishedAt)}</span> : null}
      </div>
      {r.error ? <Alert variant="error" className="mb-4">{r.error}</Alert> : null}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader>
            <CardTitle>Steps</CardTitle>
          </CardHeader>
          <CardContent>
            {r.steps.length === 0 ? <p className="text-sm text-muted-foreground">{active ? "Waiting for the worker…" : "No steps ran."}</p> : null}
            <ol className="space-y-2">
              {r.steps.map((s, i) => (
                <li key={i} className="rounded-md border p-3 text-sm">
                  <p className="flex items-center gap-2">
                    <Badge variant={s.status === "succeeded" ? "success" : s.status === "failed" ? "destructive" : "outline"}>{s.status}</Badge>
                    <span className="font-medium">{ACTION_INFO[s.type as ActionType]?.label ?? s.type}</span>
                  </p>
                  <p className="mt-1 text-xs">{s.message}</p>
                  {typeof s.output?.aiSummary === "string" ? <p className="mt-2 whitespace-pre-line rounded bg-muted/50 p-2 text-xs">{s.output.aiSummary}</p> : null}
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Files</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {r.artifacts.length === 0 ? <p className="text-xs text-muted-foreground">No files.</p> : null}
            {r.artifacts.map((a, i) => (
              <Button key={i} asChild size="sm" variant="outline">
                <a href={`/api/automation/runs/${r.id}/artifacts/${i}`}>
                  <Download /> {a.filename}
                </a>
              </Button>
            ))}
          </CardContent>
        </Card>
      </div>
      {data.recommendations.length ? (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Recommendations from this run</CardTitle>
          </CardHeader>
          <RecommendationsTable rows={JSON.parse(JSON.stringify(data.recommendations))} />
        </Card>
      ) : null}
    </>
  );
}
