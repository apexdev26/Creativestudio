import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getPageContext } from "@/server/auth/page";
import { PageHeader } from "@/components/ui/primitives";
import { WorkflowEditor } from "@/components/automation/workflow-editor";
import { TEMPLATES } from "@/lib/automation-catalog";

export const metadata = { title: "New workflow" };

export default async function NewWorkflowPage({ searchParams }: { searchParams: Promise<{ template?: string }> }) {
  const page = await getPageContext();
  if (!page.canAnywhere("automation.manage")) redirect("/dashboard?denied=1");
  const templateKey = (await searchParams).template;
  const t = TEMPLATES.find((x) => x.key === templateKey);
  const companies = page.companyOptions.filter((c) => page.can("automation.manage", c.id)).map((c) => ({ id: c.id, name: c.name }));
  return (
    <>
      <Link href="/automation" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Automation
      </Link>
      <PageHeader title={t ? `New workflow: ${t.name}` : "New workflow"} description={t?.description ?? "Choose a trigger and the actions to run."} />
      <WorkflowEditor
        initial={t ? JSON.parse(JSON.stringify({ ...t.workflow, companyId: page.can("automation.manage") ? null : (companies[0]?.id ?? null) })) : null}
        companies={companies}
        orgWide={page.can("automation.manage")}
      />
    </>
  );
}
