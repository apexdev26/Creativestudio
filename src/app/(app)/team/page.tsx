import Link from "next/link";
import { Users } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { listMembers } from "@/server/modules/members/service";
import { listRoles } from "@/server/modules/rbac/roles";
import { emailAvailable } from "@/server/modules/email/service";
import { memberListQuerySchema } from "@/lib/validation/member";
import { Alert, Avatar, Badge, Card, EmptyState, Input, PageHeader, Select, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { InviteDialog } from "@/components/team/invite-dialog";
import { formatDate, timeAgo } from "@/lib/utils";

export const metadata = { title: "Team & Members" };

const STATUS_VARIANT = { active: "success", invited: "warning", pending: "warning", deactivated: "outline" } as const;

export default async function TeamPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const page = await getPageContext();
  const parsed = memberListQuerySchema.safeParse(await searchParams);
  const query = parsed.success ? parsed.data : memberListQuerySchema.parse({});
  const canManage = page.can("members.manage");
  const [members, roles] = await Promise.all([guard(() => listMembers(page.ctx, query)), canManage ? listRoles(page.ctx) : Promise.resolve([])]);

  return (
    <>
      <PageHeader
        title="Team & Members"
        description={`${members.length} ${members.length === 1 ? "member" : "members"}`}
        actions={
          canManage ? (
            <InviteDialog
              roles={roles.filter((r) => r.permissions.every((p) => page.access.orgPermissions.has(p))).map((r) => ({ id: r.id, name: r.name, description: r.description }))}
              companies={page.companyOptions.map((c) => ({ id: c.id, name: c.name }))}
            />
          ) : null
        }
      />
      {canManage && !(await emailAvailable(page.ctx.organizationId)) ? (
        <Alert variant="warning" className="mb-4">
          Invitation emails are off: no email delivery is set up.{" "}
          {page.can("settings.manage") ? (
            <Link href="/settings#email" className="font-medium underline">
              Add your SMTP server in Settings → Email delivery
            </Link>
          ) : (
            "Ask your Super Administrator to add an SMTP server in Settings → Email delivery"
          )}
          . Until then new members still get an invitation, but you&apos;ll need to copy the one-time link and send it yourself.
        </Alert>
      ) : null}
      {canManage && members.some((m) => m.status === "pending") && query.status !== "pending" ? (
        <Link href="/team?status=pending" className="mb-4 block">
          <Alert variant="warning">
            {members.filter((m) => m.status === "pending").length} sign-up request(s) waiting for approval — review them.
          </Alert>
        </Link>
      ) : null}
      <form className="mb-4 flex flex-col gap-2 sm:flex-row" role="search">
        <Input name="q" defaultValue={query.q} placeholder="Search name or email" className="sm:max-w-xs" />
        <Select name="status" defaultValue={query.status} className="sm:w-40" aria-label="Status">
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="invited">Invited</option>
          <option value="pending">Awaiting approval</option>
          <option value="deactivated">Deactivated</option>
        </Select>
        <Select name="companyId" defaultValue={query.companyId ?? ""} className="sm:w-56" aria-label="Company">
          <option value="">All companies</option>
          {page.companyOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="outline">
          Filter
        </Button>
      </form>
      {members.length === 0 ? (
        <EmptyState icon={<Users />} title="No members found" />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Member</TH>
                <TH>Roles</TH>
                <TH className="hidden md:table-cell">Assigned companies</TH>
                <TH>Status</TH>
                <TH className="hidden lg:table-cell">Last sign-in</TH>
                <TH className="hidden xl:table-cell">Created</TH>
              </TR>
            </THead>
            <TBody>
              {members.map((m) => (
                <TR key={m.id}>
                  <TD>
                    <Link href={`/team/${m.id}`} className="flex items-center gap-3 hover:underline">
                      <Avatar name={m.name} className="rounded-full" />
                      <span className="flex flex-col">
                        <span className="font-medium">{m.name}</span>
                        <span className="text-xs text-muted-foreground">{m.email}</span>
                      </span>
                    </Link>
                  </TD>
                  <TD>
                    <div className="flex flex-wrap gap-1">
                      {m.roles.map((r) => (
                        <Badge key={r.id} variant="secondary">
                          {r.name}
                        </Badge>
                      ))}
                    </div>
                  </TD>
                  <TD className="hidden md:table-cell">
                    {m.roles.some((r) => r.key === "super_admin" || r.key === "admin") ? (
                      <span className="text-xs text-muted-foreground">All companies</span>
                    ) : m.companies.length ? (
                      <div className="flex max-w-xs flex-wrap gap-1">
                        {m.companies.slice(0, 3).map((c) => (
                          <Badge key={c.id} variant="outline">
                            {c.name}
                            {c.isApprover ? " ✓" : ""}
                          </Badge>
                        ))}
                        {m.companies.length > 3 ? <Badge variant="outline">+{m.companies.length - 3}</Badge> : null}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">None</span>
                    )}
                  </TD>
                  <TD>
                    <Badge variant={STATUS_VARIANT[m.status]}>{m.status}</Badge>
                  </TD>
                  <TD className="hidden text-muted-foreground lg:table-cell">{m.lastLoginAt ? timeAgo(m.lastLoginAt) : "Never"}</TD>
                  <TD className="hidden text-muted-foreground xl:table-cell">{formatDate(m.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </>
  );
}
