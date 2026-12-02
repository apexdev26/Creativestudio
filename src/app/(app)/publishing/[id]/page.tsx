import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { uuidParam } from "@/server/http/route";
import { getDraft, publishedObjects } from "@/server/modules/publishing/service";
import { PageHeader } from "@/components/ui/primitives";
import { AdWizard } from "@/components/publishing/ad-wizard";

export const metadata = { title: "Create ad" };

export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await getPageContext();
  const id = uuidParam.safeParse((await params).id);
  if (!id.success) notFound();
  const data = await guard(() => getDraft(page.ctx, id.data));
  const objects = data.draft.status === "published" ? await publishedObjects(page.ctx, id.data) : null;
  return (
    <>
      <Link href="/publishing" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Ad Publishing
      </Link>
      <PageHeader title={data.draft.ad.name} description={`From “${data.creative?.title}” (approved v${data.draft.creativeVersionNo})`} />
      <AdWizard key={data.draft.status} data={JSON.parse(JSON.stringify(data))} objects={JSON.parse(JSON.stringify(objects))} />
    </>
  );
}
