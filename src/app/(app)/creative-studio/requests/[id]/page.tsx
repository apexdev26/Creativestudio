import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { LogoImage } from "@/components/ui/logo-image";
import { getPageContext, guard } from "@/server/auth/page";
import { getCreativeRequest } from "@/server/modules/creatives/requests";
import { uuidParam } from "@/server/http/route";
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { AutoRefresh } from "@/components/creatives/auto-refresh";
import { RequestActions, CompanyBatchSubmit } from "@/components/creatives/request-actions";
import { APPROVAL_STATUS_LABEL, APPROVAL_VARIANT, CREATIVE_TYPE_INFO, REQUEST_STATUS_LABEL, STATUS_VARIANT } from "@/lib/creative-options";
import { formatDateTime } from "@/lib/utils";
import { notFound } from "next/navigation";

export const metadata = { title: "Creative request" };

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await getPageContext();
  const id = uuidParam.safeParse((await params).id);
  if (!id.success) notFound();
  const r = await guard(() => getCreativeRequest(page.ctx, id.data));
  const active = r.status === "queued" || r.status === "processing";
  const canControl = r.companies.every((c) => page.can("creatives.generate", c.companyId));
  const o = r.options;

  return (
    <>
      <Link href="/creative-studio" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Creative Studio
      </Link>
      <PageHeader
        title={r.title}
        description={`${CREATIVE_TYPE_INFO[o.creativeType].label} · ${o.variations} variation${o.variations === 1 ? "" : "s"} per company${o.sizes.length ? ` · ${o.sizes.map((s) => s.key).join(", ")}` : ""} · created ${formatDateTime(r.createdAt)}`}
        actions={canControl ? <RequestActions id={r.id} status={r.status} /> : null}
      />
      {active ? <AutoRefresh intervalMs={4000} /> : null}
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={STATUS_VARIANT[r.status]}>{REQUEST_STATUS_LABEL[r.status]}</Badge>
        <span className="text-muted-foreground">
          {r.counts.completed}/{r.counts.variations} creatives ready{r.counts.failed ? ` · ${r.counts.failed} failed` : ""}
        </span>
        <span className="text-xs text-muted-foreground">
          Copy: <span className="font-mono">{r.providers.text.model}</span>
          {r.providers.image ? (
            <>
              {" "}
              · Images: <span className="font-mono">{r.providers.image.model}</span>
            </>
          ) : null}
        </span>
      </div>
      <details className="mb-5 rounded-md border bg-card p-3 text-sm">
        <summary className="cursor-pointer text-xs font-medium">Prompt</summary>
        <p className="mt-2 whitespace-pre-line text-muted-foreground">{r.prompt}</p>
      </details>

      <div className="flex flex-col gap-5">
        {r.companies.map((c) => {
          const drafts = c.variations.filter((v) => v.generationStatus === "completed" && ["draft", "rejected", "revision_requested"].includes(v.approvalStatus)).length;
          return (
            <Card key={c.id}>
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-2 space-y-0">
                <div className="flex items-center gap-3">
                  {c.hasLogo ? (
                    <LogoImage src={`/api/companies/${c.companyId}/logo`} name={c.companyName} className="size-9 rounded-md border bg-card object-contain" />
                  ) : null}
                  <div>
                    <CardTitle>{c.companyName}</CardTitle>
                    <CardDescription>
                      <Badge variant={STATUS_VARIANT[c.status]}>{c.status === "completed" ? "Copy ready" : c.status}</Badge>
                    </CardDescription>
                  </div>
                </div>
                {drafts && page.can("creatives.assign", c.companyId) ? <CompanyBatchSubmit requestId={r.id} companyId={c.companyId} count={drafts} /> : null}
              </CardHeader>
              <CardContent className="space-y-3">
                {c.error ? <Alert variant="error">Copy generation failed: {c.error}</Alert> : null}
                {c.adaptedPrompt ? (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-muted-foreground">Prompt adapted for {c.companyName}</summary>
                    <p className="mt-1 whitespace-pre-line">{c.adaptedPrompt}</p>
                  </details>
                ) : null}
                {c.variations.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{c.status === "failed" || c.status === "cancelled" ? "No creatives." : "Writing copy…"}</p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {c.variations.map((v) => {
                      const thumb = v.assets[0];
                      return (
                        <Link key={v.id} href={`/creative-studio/creatives/${v.id}`} className="group overflow-hidden rounded-lg border bg-card hover:ring-1 hover:ring-primary">
                          <div className="flex aspect-square items-center justify-center bg-muted">
                            {thumb ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={`/api/media/${thumb.mediaId}/file`} alt={v.title} className="size-full object-contain" loading="lazy" />
                            ) : v.generationStatus === "completed" ? (
                              <p className="p-4 text-center text-sm font-medium">{v.headline || v.title}</p>
                            ) : (
                              <Badge variant={STATUS_VARIANT[v.generationStatus]}>{v.generationStatus === "processing" ? "Generating images…" : v.generationStatus}</Badge>
                            )}
                          </div>
                          <div className="space-y-1 p-3">
                            <p className="truncate text-sm font-medium">{v.title}</p>
                            <p className="line-clamp-2 text-xs text-muted-foreground">{v.headline}</p>
                            <div className="flex flex-wrap gap-1">
                              <Badge variant={APPROVAL_VARIANT[v.approvalStatus]}>{APPROVAL_STATUS_LABEL[v.approvalStatus]}</Badge>
                              {v.compliance.ai ? <Badge variant={v.compliance.ai.status === "pass" ? "success" : v.compliance.ai.status === "high_risk" ? "destructive" : "warning"}>AI check: {v.compliance.ai.status.replace("_", " ")}</Badge> : null}
                              {v.assets.length > 1 ? <Badge variant="outline">{v.assets.length} files</Badge> : null}
                            </div>
                            {v.generationError ? <p className="line-clamp-2 text-[11px] text-destructive">{v.generationError}</p> : null}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
