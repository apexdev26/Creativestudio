import { redirect } from "next/navigation";
import { getPageContext } from "@/server/auth/page";
import { CompanyForm } from "@/components/companies/company-form";
import { PageHeader } from "@/components/ui/primitives";

export const metadata = { title: "Add company" };

export default async function NewCompanyPage() {
  const page = await getPageContext();
  if (!page.can("companies.manage")) redirect("/companies");
  return (
    <div className="max-w-4xl">
      <PageHeader title="Add company" description="Brand guidelines, logo and team members can be added after creation." />
      <CompanyForm />
    </div>
  );
}
