import Link from "next/link";
import { redirect } from "next/navigation";
import { Send } from "lucide-react";
import { getPageContext } from "@/server/auth/page";
import { listDrafts, listReadyCreatives } from "@/server/modules/publishing/service";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, PageHeader, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { CreateAdButton } from "@/components/publishing/create-ad-button";
import { MetaStatus } from "@/components/meta/meta-action";
import { CREATIVE_TYPE_INFO } from "@/lib/creative-options";
import { timeAgo } from "@/lib/utils";

export const metadata = { title: "Ad Publishing" };

const DRAFT_VARIANT = { draft: "outline", publishing: "secondary", published: "success", failed: "destructive" } as const;

export default async function PublishingPage() {
  const page = await getPageContext();
  if (!page.canAnywhere("campaigns.view")) redirect("/dashboard?denied=1");
  const canCreate = page.canAnywhere("campaigns.create");
  const [ready, drafts] = await Promise.all([canCreate ? listReadyCreatives(page.ctx, { companyId: page.selectedCompanyId ?? undefined }) : Promise.resolve([]), listDrafts(page.ctx, { companyId: page.selectedCompanyId ?? undefined })]);

  return (
    <>
      <PageHeader title="Ad Publishing" description="Turn approved creatives into Meta ads. Everything is created PAUSED; activating delivery is a separate, confirmed step." />

      {canCreate ? (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Approved creatives</CardTitle>
            <CardDescription>Only creatives whose current version is approved can be published.</CardDescription>
          </CardHeader>
          <CardContent>
            {ready.length === 0 ? (
              <EmptyState icon={<Send className="size-6" />} title="No approved creatives yet" description="Creatives approved in the Approval Center appear here." />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {ready.map((r) => (
                  <div key={r.id} className="overflow-hidden rounded-lg border bg-card">
                    <div className="flex aspect-[4/3] items-center justify-center bg-muted">
                      {r.thumbnailMediaId ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={`/api/media/${r.thumbnailMediaId}/file`} alt={r.title} className="size-full object-contain" loading="lazy" />
                      ) : null}
                    </div>
                    <div className="space-y-1.5 p-3">
                      <p className="truncate text-sm font-medium">{r.title}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {r.companyName} · {CREATIVE_TYPE_INFO[r.creativeType].label} · v{r.versionNo} · {r.sizes.join(", ")}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="success">Approved</Badge>
                        {r.publishedAds ? <Badge variant="outline">{r.publishedAds} ad{r.publishedAds === 1 ? "" : "s"} published</Badge> : null}
                        {r.drafts ? <Badge variant="warning">{r.drafts} draft{r.drafts === 1 ? "" : "s"}</Badge> : null}
                      </div>
                      <CreateAdButton creativeId={r.id} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Ad drafts & publishing history</CardTitle>
        </CardHeader>
        {drafts.length === 0 ? (
          <CardContent>
            <EmptyState title="No ad drafts yet" />
          </CardContent>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Ad</TH>
                <TH>Company</TH>
                <TH>Draft</TH>
                <TH>On Meta</TH>
                <TH className="hidden md:table-cell">Updated</TH>
              </TR>
            </THead>
            <TBody>
              {drafts.map((d) => (
                <TR key={d.id}>
                  <TD>
                    <Link href={`/publishing/${d.id}`} className="font-medium hover:underline">
                      {d.adName}
                    </Link>
                    <p className="text-[11px] text-muted-foreground">
                      {d.creativeTitle} · v{d.versionNo}
                      {d.createdByName ? ` · by ${d.createdByName}` : ""}
                    </p>
                    {d.lastError ? <p className="max-w-md text-[11px] text-destructive">{d.lastError}</p> : null}
                  </TD>
                  <TD className="text-xs">{d.companyName}</TD>
                  <TD>
                    <Badge variant={DRAFT_VARIANT[d.status]}>{d.status}</Badge>
                  </TD>
                  <TD>{d.metaAdId ? <MetaStatus status={d.adStatus} effective={d.adEffectiveStatus} /> : <span className="text-xs text-muted-foreground">—</span>}</TD>
                  <TD className="hidden text-xs text-muted-foreground md:table-cell">{timeAgo(d.updatedAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
