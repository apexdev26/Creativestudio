import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { getCreative } from "@/server/modules/creatives/variations";
import { uuidParam } from "@/server/http/route";
import { PageHeader } from "@/components/ui/primitives";
import { AutoRefresh } from "@/components/creatives/auto-refresh";
import { CreativeEditor } from "@/components/creatives/creative-editor";

export const metadata = { title: "Creative" };

export default async function CreativePage({ params }: { params: Promise<{ id: string }> }) {
  const page = await getPageContext();
  const id = uuidParam.safeParse((await params).id);
  if (!id.success) notFound();
  const c = await guard(() => getCreative(page.ctx, id.data));
  const busy = ["pending", "queued", "processing"].includes(c.generationStatus);
  return (
    <>
      {c.request ? (
        <Link href={`/creative-studio/requests/${c.request.id}`} className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" /> {c.request.title}
        </Link>
      ) : null}
      <PageHeader title={c.title} description={`${c.companyName} · version ${c.currentVersionNo || "—"}`} />
      {busy ? <AutoRefresh intervalMs={4000} /> : null}
      <CreativeEditor key={`${c.currentVersionNo}:${c.generationStatus}:${c.approvalStatus}`} c={JSON.parse(JSON.stringify(c))} />
    </>
  );
}
