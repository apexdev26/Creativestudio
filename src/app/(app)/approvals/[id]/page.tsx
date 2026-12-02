import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { uuidParam } from "@/server/http/route";
import { getCreative } from "@/server/modules/creatives/variations";
import { getApprovalState } from "@/server/modules/approvals/service";
import { PageHeader } from "@/components/ui/primitives";
import { ReviewView } from "@/components/approvals/review-view";

export const metadata = { title: "Review creative" };

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const page = await getPageContext();
  const id = uuidParam.safeParse((await params).id);
  if (!id.success) notFound();
  const [creative, approval] = await guard(() => Promise.all([getCreative(page.ctx, id.data), getApprovalState(page.ctx, id.data)]));
  return (
    <>
      <Link href="/approvals" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Approval Center
      </Link>
      <PageHeader title={creative.title} description={`${creative.companyName} · version ${creative.currentVersionNo}`} />
      <ReviewView
        key={`${creative.currentVersionNo}:${approval.approvalStatus}:${approval.comments.length}:${approval.history.length}`}
        creative={JSON.parse(JSON.stringify(creative))}
        approval={JSON.parse(JSON.stringify(approval))}
        userId={page.ctx.userId}
        canCreateAds={page.can("campaigns.create", creative.companyId)}
      />
    </>
  );
}
