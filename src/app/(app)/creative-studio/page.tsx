import Link from "next/link";
import { redirect } from "next/navigation";
import { getPageContext } from "@/server/auth/page";
import { listModels, listProviders } from "@/server/modules/ai/config";
import { listCreativeRequests, listPrompts, listStudioCompanies } from "@/server/modules/creatives/requests";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, PageHeader, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { StudioForm } from "@/components/creatives/studio-form";
import { AutoRefresh } from "@/components/creatives/auto-refresh";
import { CREATIVE_TYPE_INFO, REQUEST_STATUS_LABEL, STATUS_VARIANT } from "@/lib/creative-options";
import { timeAgo } from "@/lib/utils";

export const metadata = { title: "AI Creative Studio" };

export default async function CreativeStudioPage() {
  const page = await getPageContext();
  if (!page.canAnywhere("creatives.generate")) redirect("/dashboard?denied=1");
  const [companies, providers, models, prompts, requests] = await Promise.all([
    listStudioCompanies(page.ctx),
    listProviders(page.ctx),
    listModels(page.ctx),
    listPrompts(page.ctx),
    listCreativeRequests(page.ctx, { limit: 25 }),
  ]);
  const active = requests.some((r) => r.status === "queued" || r.status === "processing");

  return (
    <>
      <PageHeader title="AI Creative Studio" description="One prompt, many companies: generate company-specific ad creatives in every size, then send them for approval." />
      <StudioForm
        companies={JSON.parse(JSON.stringify(companies))}
        providers={providers.map((p) => ({ key: p.providerKey, name: p.name, configured: p.configured && p.isEnabled, defaultModels: p.defaultModels }))}
        models={models.filter((m) => m.isEnabled).map((m) => ({ providerKey: m.providerKey, modelId: m.modelId, capabilities: m.capabilities }))}
        prompts={prompts.map((p) => ({ id: p.id, title: p.title, prompt: p.prompt }))}
        canAssignAny={page.canAnywhere("creatives.assign")}
      />

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Generation queue</CardTitle>
          <CardDescription>Requests run in the background — you can leave this page. You&apos;ll get a notification when each request finishes.</CardDescription>
        </CardHeader>
        {active ? <AutoRefresh intervalMs={5000} /> : null}
        {requests.length === 0 ? (
          <CardContent>
            <EmptyState title="No creative requests yet" description="Select companies, write a prompt and click Review & generate." />
          </CardContent>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Request</TH>
                <TH>Type</TH>
                <TH>Status</TH>
                <TH className="text-right">Companies</TH>
                <TH className="text-right">Creatives</TH>
                <TH className="hidden md:table-cell">Created</TH>
              </TR>
            </THead>
            <TBody>
              {requests.map((r) => (
                <TR key={r.id}>
                  <TD>
                    <Link href={`/creative-studio/requests/${r.id}`} className="font-medium hover:underline">
                      {r.title}
                    </Link>
                  </TD>
                  <TD className="text-xs">{CREATIVE_TYPE_INFO[r.creativeType].label}</TD>
                  <TD>
                    <Badge variant={STATUS_VARIANT[r.status]}>{REQUEST_STATUS_LABEL[r.status]}</Badge>
                  </TD>
                  <TD className="text-right tabular-nums">{r.counts.companies}</TD>
                  <TD className="text-right tabular-nums">
                    {r.counts.completed}/{r.counts.variations}
                    {r.counts.failed ? <span className="ml-1 text-destructive">({r.counts.failed} failed)</span> : null}
                  </TD>
                  <TD className="hidden text-xs text-muted-foreground md:table-cell">{timeAgo(r.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
