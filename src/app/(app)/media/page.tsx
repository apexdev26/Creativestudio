import Link from "next/link";
import { redirect } from "next/navigation";
import { Film } from "lucide-react";
import { getPageContext } from "@/server/auth/page";
import { listMedia, listMediaTags, mediaListQuery } from "@/server/modules/media/service";
import { storageInfo } from "@/server/modules/storage";
import { Badge, Card, CardContent, EmptyState, Input, PageHeader, Select } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { MediaUpload, MediaTile } from "@/components/media/media-library";

export const metadata = { title: "Media Library" };

export default async function MediaPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const page = await getPageContext();
  if (!page.canAnywhere("creatives.view")) redirect("/dashboard?denied=1");
  const sp = await searchParams;
  const parsed = mediaListQuery.safeParse(Object.fromEntries(Object.entries(sp).filter(([, v]) => v)));
  const q = parsed.success ? parsed.data : mediaListQuery.parse({});
  if (!sp.companyId && page.selectedCompanyId && !("all" in sp)) q.companyId = page.selectedCompanyId;
  const [res, tags] = await Promise.all([listMedia(page.ctx, q), listMediaTags(page.ctx)]);
  const uploadCompanies = page.companyOptions.filter((c) => page.can("media.manage", c.id)).map((c) => ({ id: c.id, name: c.name }));
  const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
  const qs = (patch: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...patch })) if (v !== undefined && v !== "" && !(k === "pageSize" && v === 36) && !(k === "page" && v === 1)) p.set(k, String(v));
    return `/media?${p.toString()}`;
  };
  const info = storageInfo();

  return (
    <>
      <PageHeader
        title="Media Library"
        description={`Images and videos per company — AI-generated and uploaded. Stored privately (${info.driver === "s3" ? "S3 object storage" : "local disk — configure S3 for production"}).`}
        actions={uploadCompanies.length ? <MediaUpload companies={uploadCompanies} defaultCompanyId={q.companyId ?? uploadCompanies[0]!.id} /> : null}
      />
      <Card className="mb-4">
        <CardContent className="pt-4">
          <form method="get" action="/media" className="grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
            <Input name="q" defaultValue={q.q ?? ""} placeholder="Search name or tag" aria-label="Search" className="lg:col-span-2" />
            <Select name="companyId" defaultValue={q.companyId ?? ""} aria-label="Company">
              <option value="">All companies</option>
              {page.companyOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select name="kind" defaultValue={q.kind ?? ""} aria-label="Type">
              <option value="">Images & videos</option>
              <option value="image">Images</option>
              <option value="video">Videos</option>
            </Select>
            <Select name="source" defaultValue={q.source ?? ""} aria-label="Source">
              <option value="">Any source</option>
              <option value="ai_generated">AI generated</option>
              <option value="uploaded">Uploaded</option>
            </Select>
            <Select name="status" defaultValue={q.status ?? ""} aria-label="Creative status">
              <option value="">Any status</option>
              <option value="approved">In approved creatives</option>
              <option value="pending">Pending approval</option>
              <option value="rejected">In rejected creatives</option>
              <option value="draft">In draft creatives</option>
              <option value="published">Published to Meta</option>
              <option value="unused">Not used by a creative</option>
            </Select>
            <div className="flex gap-2">
              <Select name="tag" defaultValue={q.tag ?? ""} aria-label="Tag">
                <option value="">Any tag</option>
                {tags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
              <input type="hidden" name="all" value="1" />
              <Button type="submit" variant="outline">
                Filter
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {res.items.length === 0 ? (
        <EmptyState icon={<Film className="size-6" />} title="No media found" description="Generated creatives and uploads appear here." />
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">{res.total.toLocaleString("en-US")} items</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {res.items.map((m) => (
              <MediaTile key={m.id} m={{ id: m.id, filename: m.filename, title: m.title, kind: m.kind, source: m.source, width: m.width, height: m.height, companyName: m.companyName, versionNo: m.versionNo, tags: m.tags }} canManage={page.can("media.manage", m.companyId)} />
            ))}
          </div>
          {pages > 1 ? (
            <div className="mt-4 flex items-center justify-center gap-2 text-sm">
              {q.page > 1 ? <Link href={qs({ page: q.page - 1, all: 1 })}>← Previous</Link> : null}
              <Badge variant="outline">
                Page {q.page} of {pages}
              </Badge>
              {q.page < pages ? <Link href={qs({ page: q.page + 1, all: 1 })}>Next →</Link> : null}
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
