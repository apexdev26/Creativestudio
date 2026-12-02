import Link from "next/link";
import { z } from "zod";
import { ScrollText } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { listAuditLogs } from "@/server/modules/audit/service";
import { Badge, Card, EmptyState, Input, PageHeader, Select, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/utils";

export const metadata = { title: "Audit Logs" };

const query = z.object({
  q: z.string().max(100).optional(),
  companyId: z.union([z.uuid(), z.literal("none")]).optional().catch(undefined),
  entityType: z.enum(["company", "user", "role", "organization"]).optional().catch(undefined),
  status: z.enum(["success", "failure"]).optional().catch(undefined),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  page: z.coerce.number().int().min(1).optional().catch(1),
});

function JsonCell({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-muted-foreground">—</span>;
  const text = JSON.stringify(value);
  return (
    <code className="block max-w-xs truncate font-mono text-[11px] text-muted-foreground" title={text}>
      {text}
    </code>
  );
}

export default async function AuditLogsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const page = await getPageContext();
  const raw = await searchParams;
  const q = query.parse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== "")));
  const result = await guard(() =>
    listAuditLogs(page.ctx, {
      q: q.q,
      companyId: q.companyId,
      entityType: q.entityType,
      status: q.status,
      from: q.from ? new Date(`${q.from}T00:00:00Z`) : undefined,
      to: q.to ? new Date(`${q.to}T23:59:59Z`) : undefined,
      page: q.page,
      pageSize: 50,
    }),
  );
  const names = new Map(page.companyOptions.map((c) => [c.id, c.name]));
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const link = (p: number) => `?${new URLSearchParams({ ...Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "page")), page: String(p) })}`;

  return (
    <>
      <PageHeader title="Audit Logs" description={`${result.total} recorded events · append-only`} />
      <form className="mb-4 flex flex-wrap gap-2 [&>*]:min-w-36 [&>*]:flex-1" role="search">
        <Input name="q" defaultValue={q.q} placeholder="Action, actor, entity id" className="min-w-56" />
        <Select name="companyId" defaultValue={q.companyId ?? ""} aria-label="Company">
          <option value="">All companies</option>
          <option value="none">Organization-level</option>
          {page.companyOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select name="entityType" defaultValue={q.entityType ?? ""} aria-label="Entity">
          <option value="">All entities</option>
          <option value="company">Company</option>
          <option value="user">Member</option>
          <option value="role">Role</option>
          <option value="organization">Organization</option>
        </Select>
        <Select name="status" defaultValue={q.status ?? ""} aria-label="Status">
          <option value="">Any status</option>
          <option value="success">Success</option>
          <option value="failure">Failure</option>
        </Select>
        <Input type="date" name="from" defaultValue={q.from} aria-label="From date" title="From date" />
        <Input type="date" name="to" defaultValue={q.to} aria-label="To date" title="To date" />
        <Button type="submit" variant="outline" className="!flex-none">
          Filter
        </Button>
      </form>
      {result.items.length === 0 ? (
        <EmptyState icon={<ScrollText />} title="No audit events match" />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Time</TH>
                <TH>Actor</TH>
                <TH>Action</TH>
                <TH>Company</TH>
                <TH className="hidden lg:table-cell">Entity</TH>
                <TH className="hidden xl:table-cell">Previous</TH>
                <TH className="hidden xl:table-cell">New</TH>
                <TH>Status</TH>
                <TH className="hidden md:table-cell">IP</TH>
              </TR>
            </THead>
            <TBody>
              {result.items.map((a) => (
                <TR key={a.id}>
                  <TD className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(a.createdAt)}</TD>
                  <TD className="text-xs">{a.actorEmail ?? "system"}</TD>
                  <TD className="font-mono text-xs">{a.action}</TD>
                  <TD className="text-xs">{a.companyId ? (names.get(a.companyId) ?? <span className="text-muted-foreground">(removed)</span>) : "—"}</TD>
                  <TD className="hidden font-mono text-[11px] text-muted-foreground lg:table-cell">
                    {a.entityType}:{a.entityId?.slice(0, 8)}
                  </TD>
                  <TD className="hidden xl:table-cell">
                    <JsonCell value={a.previousValue} />
                  </TD>
                  <TD className="hidden xl:table-cell">
                    <JsonCell value={a.newValue} />
                  </TD>
                  <TD>{a.status === "success" ? <Badge variant="success">success</Badge> : <Badge variant="destructive">failure</Badge>}</TD>
                  <TD className="hidden text-xs text-muted-foreground md:table-cell">{a.ipAddress ?? "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      {pages > 1 ? (
        <nav className="mt-4 flex items-center justify-end gap-2 text-sm" aria-label="Pagination">
          {result.page > 1 ? (
            <Link className="rounded-md border px-3 py-1 hover:bg-accent" href={link(result.page - 1)}>
              Previous
            </Link>
          ) : null}
          <span className="text-muted-foreground">
            Page {result.page} of {pages}
          </span>
          {result.page < pages ? (
            <Link className="rounded-md border px-3 py-1 hover:bg-accent" href={link(result.page + 1)}>
              Next
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
