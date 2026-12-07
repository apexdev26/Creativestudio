import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getPageContext } from "@/server/auth/page";
import { listModels, listProviders } from "@/server/modules/ai/config";
import { listJobs } from "@/server/modules/ai/jobs";
import { monthlySpend, usageSummary } from "@/server/modules/ai/runtime";
import { AI_PROVIDERS } from "@/server/db/schema";
import { PROVIDER_INFO } from "@/server/modules/ai/providers/registry";
import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, PageHeader, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { ProviderCard } from "@/components/ai/provider-card";
import { ModelsTable } from "@/components/ai/models-table";
import { AiPlayground } from "@/components/ai/playground";
import { JobsTable } from "@/components/ai/jobs-table";
import { cn } from "@/lib/utils";

export const metadata = { title: "AI Integrations" };

const TABS = [
  { key: "providers", label: "Providers", admin: true },
  { key: "models", label: "Models & pricing", admin: true },
  { key: "playground", label: "Playground", admin: false },
  { key: "jobs", label: "Jobs", admin: false },
  { key: "usage", label: "Usage", admin: true },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default async function AiIntegrationsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const page = await getPageContext();
  const isAdmin = page.can("integrations.manage");
  const canGenerate = page.canAnywhere("creatives.generate");
  if (!isAdmin && !canGenerate) redirect("/dashboard?denied=1");
  const tabs = TABS.filter((t) => isAdmin || !t.admin);
  const requested = z.enum(["providers", "models", "playground", "jobs", "usage"]).catch(tabs[0]!.key).parse((await searchParams).tab);
  const tab: Tab = tabs.some((t) => t.key === requested) ? requested : tabs[0]!.key;

  const [providers, models] = await Promise.all([listProviders(page.ctx), listModels(page.ctx)]);
  const names = new Map(page.companyOptions.map((c) => [c.id, c.name]));
  const anyConfigured = providers.some((p) => p.configured);

  return (
    <>
      <PageHeader title="AI Integrations" description="Connect AI providers with your own API keys, choose models, control spend, and try AI tasks." />
      {!anyConfigured ? (
        <Alert variant="info" className="mb-4">
          No AI provider is connected yet. {isAdmin ? "Add an API key below, then run Test connection." : "Ask an administrator to connect a provider."}
        </Alert>
      ) : null}
      <nav className="mb-5 flex gap-1 overflow-x-auto border-b" aria-label="AI sections">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/ai-integrations?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm", tab === t.key ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "providers" ? <ProvidersTab providers={providers} models={models} orgId={page.ctx.organizationId} canManage={isAdmin} /> : null}
      {tab === "models" ? (
        <Card>
          <CardContent className="pt-5">
            <ModelsTable
              canManage={isAdmin}
              providers={AI_PROVIDERS.map((k) => ({ key: k, name: PROVIDER_INFO[k].name }))}
              rows={models.map((m) => ({ id: m.id, providerKey: m.providerKey, modelId: m.modelId, capabilities: m.capabilities, inputPricePerM: m.inputPricePerM, outputPricePerM: m.outputPricePerM, imagePrice: m.imagePrice, isEnabled: m.isEnabled }))}
            />
          </CardContent>
        </Card>
      ) : null}
      {tab === "playground" ? (
        <AiPlayground
          companies={page.companyOptions.filter((c) => page.can("creatives.generate", c.id)).map((c) => ({ id: c.id, name: c.name }))}
          providers={providers.map((p) => ({ key: p.providerKey, name: p.name, configured: p.configured && p.isEnabled }))}
        />
      ) : null}
      {tab === "jobs" ? <JobsTab ctx={page.ctx} names={names} /> : null}
      {tab === "usage" ? <UsageTab orgId={page.ctx.organizationId} /> : null}
    </>
  );
}

async function ProvidersTab({ providers, models, orgId, canManage }: { providers: Awaited<ReturnType<typeof listProviders>>; models: Awaited<ReturnType<typeof listModels>>; orgId: string; canManage: boolean }) {
  const spends = await Promise.all(providers.map((p) => monthlySpend(orgId, p.providerKey)));
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {providers.map((p, i) => (
        <ProviderCard
          // Remount when saved state changes so uncontrolled inputs pick up new defaults.
          key={`${p.providerKey}:${p.status}:${p.keyHint}:${JSON.stringify(p.defaultModels)}:${JSON.stringify(p.limits)}:${p.isDefault}:${p.isEnabled}`}
          canManage={canManage}
          models={models.filter((m) => m.providerKey === p.providerKey)}
          p={JSON.parse(JSON.stringify({ ...p, keyHintMasked: p.keyHint, keyHint: PROVIDER_INFO[p.providerKey].keyHint, monthSpend: spends[i] ?? 0 }))}
        />
      ))}
      <Card>
        <CardHeader>
          <CardTitle>Video generation</CardTitle>
          <CardDescription>Not available yet. Video APIs differ widely in availability, price and latency; they will be added as separate adapters running as background jobs. Video creative types are shown but disabled in the Creative Studio until then.</CardDescription>
        </CardHeader>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Midjourney and invideo</CardTitle>
          <CardDescription>Not connectable — neither offers an official API that a server can call (checked December 2026).</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          <p>
            <span className="font-medium">Midjourney</span> has no public API. Services selling a &quot;Midjourney API&quot; automate consumer accounts, which Midjourney&apos;s terms forbid (risking the account), so they aren&apos;t supported. Leonardo.Ai offers many comparable image models through an official API.
          </p>
          <p>
            <span className="font-medium">invideo</span> offers an MCP connector for personal AI assistants (sign in with your invideo account), not a server-side API. Make videos in invideo, then upload the finished files to the Media Library to use them in creatives and ads.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

async function JobsTab({ ctx, names }: { ctx: Parameters<typeof listJobs>[0]; names: Map<string, string> }) {
  const jobs = await listJobs(ctx, { limit: 100 });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Generation queue</CardTitle>
        <CardDescription>Background jobs run on the worker with automatic retries for transient errors. This page refreshes while jobs are active.</CardDescription>
      </CardHeader>
      <JobsTable
        rows={jobs.map((j) => ({
          id: j.id,
          jobType: j.jobType,
          companyName: j.companyId ? (names.get(j.companyId) ?? null) : null,
          status: j.status,
          attempts: j.attempts,
          maxAttempts: j.maxAttempts,
          error: j.error,
          createdAt: j.createdAt.toISOString(),
          finishedAt: j.finishedAt?.toISOString() ?? null,
          runAfter: j.runAfter.toISOString(),
          output: j.output ? { images: (j.output as { images?: unknown }).images, variations: (j.output as { variations?: unknown }).variations } : null,
        }))}
      />
    </Card>
  );
}

async function UsageTab({ orgId }: { orgId: string }) {
  const [rows, total] = await Promise.all([usageSummary(orgId), monthlySpend(orgId)]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Usage this month</CardTitle>
        <CardDescription>Estimated spend: ${total.toFixed(2)} (from model prices; your provider invoice is authoritative).</CardDescription>
      </CardHeader>
      {rows.length === 0 ? (
        <CardContent>
          <EmptyState title="No AI usage this month" />
        </CardContent>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Provider</TH>
              <TH>Model</TH>
              <TH className="text-right">Requests</TH>
              <TH className="text-right">Failed / refused</TH>
              <TH className="text-right">Input tokens</TH>
              <TH className="text-right">Output tokens</TH>
              <TH className="text-right">Images</TH>
              <TH className="text-right">Est. cost</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={`${r.providerKey}:${r.model}`}>
                <TD className="text-xs">{r.providerKey}</TD>
                <TD className="font-mono text-xs">{r.model}</TD>
                <TD className="text-right tabular-nums">{r.requests.toLocaleString("en-US")}</TD>
                <TD className="text-right tabular-nums">{r.failures}</TD>
                <TD className="text-right tabular-nums">{r.inputTokens.toLocaleString("en-US")}</TD>
                <TD className="text-right tabular-nums">{r.outputTokens.toLocaleString("en-US")}</TD>
                <TD className="text-right tabular-nums">{r.images}</TD>
                <TD className="text-right tabular-nums">
                  {r.costUsd === null ? "—" : `$${r.costUsd.toFixed(4)}`}
                  {r.unpriced ? <p className="text-[10px] text-muted-foreground">{r.unpriced} unpriced</p> : null}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  );
}
