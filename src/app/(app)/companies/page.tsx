import Link from "next/link";
import { Building, Plus } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { listCompanies } from "@/server/modules/companies/service";
import { companyListQuerySchema } from "@/lib/validation/company";
import { Avatar, Badge, Card, EmptyState, Input, PageHeader, Select, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Companies" };

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const page = await getPageContext();
  const raw = await searchParams;
  const parsed = companyListQuerySchema.safeParse(raw);
  const query = parsed.success ? parsed.data : companyListQuerySchema.parse({});
  const result = await guard(() => listCompanies(page.ctx, query));
  const canManage = page.can("companies.manage");
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const qs = (p: number) => `?${new URLSearchParams({ ...(query.q ? { q: query.q } : {}), status: query.status, page: String(p) })}`;

  return (
    <>
      <PageHeader
        title="Companies"
        description={`${result.total} ${result.total === 1 ? "company" : "companies"}${page.access.accessAll ? "" : " assigned to you"}`}
        actions={
          canManage ? (
            <Button asChild size="sm">
              <Link href="/companies/new">
                <Plus /> Add company
              </Link>
            </Button>
          ) : null
        }
      />
      <form className="mb-4 flex flex-col gap-2 sm:flex-row" role="search">
        <Input name="q" defaultValue={query.q} placeholder="Search by name, DBA or industry" className="sm:max-w-xs" />
        <Select name="status" defaultValue={query.status} className="sm:w-40" aria-label="Status">
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </Select>
        <Button type="submit" variant="outline">
          Filter
        </Button>
      </form>

      {result.items.length === 0 ? (
        <EmptyState
          icon={<Building />}
          title={query.q || query.status !== "all" ? "No companies match your filters" : "No companies yet"}
          description={canManage ? "Add the companies you manage advertising for." : "You haven't been assigned to any companies yet."}
          action={
            canManage ? (
              <Button asChild size="sm">
                <Link href="/companies/new">Add company</Link>
              </Button>
            ) : null
          }
        />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Company</TH>
                <TH className="hidden md:table-cell">Industry</TH>
                <TH className="hidden lg:table-cell">Website</TH>
                <TH>Meta ad account</TH>
                <TH className="hidden sm:table-cell">Members</TH>
                <TH>Status</TH>
                <TH className="hidden xl:table-cell">Created</TH>
              </TR>
            </THead>
            <TBody>
              {result.items.map((c) => (
                <TR key={c.id}>
                  <TD>
                    <Link href={`/companies/${c.id}`} className="flex items-center gap-3 font-medium hover:underline">
                      <Avatar name={c.name} src={c.logoUrl} color={c.brandColor} />
                      <span className="flex flex-col">
                        <span>{c.name}</span>
                        {c.dbaName ? <span className="text-xs font-normal text-muted-foreground">DBA {c.dbaName}</span> : null}
                      </span>
                      {c.isDemo ? <Badge variant="warning">DEMO</Badge> : null}
                    </Link>
                  </TD>
                  <TD className="hidden text-muted-foreground md:table-cell">{c.industry ?? "—"}</TD>
                  <TD className="hidden max-w-48 truncate text-muted-foreground lg:table-cell">{c.website ?? "—"}</TD>
                  <TD>
                    {c.metaAdAccountId ? (
                      <Badge variant="secondary" title="ID recorded; live connection arrives in Phase 2">
                        {c.metaAdAccountId}
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not linked</span>
                    )}
                  </TD>
                  <TD className="hidden tabular-nums sm:table-cell">{c.memberCount}</TD>
                  <TD>{c.status === "active" ? <Badge variant="success">Active</Badge> : <Badge variant="outline">Inactive</Badge>}</TD>
                  <TD className="hidden text-muted-foreground xl:table-cell">{formatDate(c.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      {pages > 1 ? (
        <nav className="mt-4 flex items-center justify-end gap-2 text-sm" aria-label="Pagination">
          {query.page > 1 ? (
            <Link className="rounded-md border px-3 py-1 hover:bg-accent" href={qs(query.page - 1)}>
              Previous
            </Link>
          ) : null}
          <span className="text-muted-foreground">
            Page {query.page} of {pages}
          </span>
          {query.page < pages ? (
            <Link className="rounded-md border px-3 py-1 hover:bg-accent" href={qs(query.page + 1)}>
              Next
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
