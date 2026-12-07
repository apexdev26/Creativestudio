import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import { getPageContext, guard } from "@/server/auth/page";
import { getMember } from "@/server/modules/members/service";
import { listRoles } from "@/server/modules/rbac/roles";
import { listAuditLogs } from "@/server/modules/audit/service";
import { Avatar, Badge, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";
import { MemberEditor } from "@/components/team/member-editor";
import { ResetMfaButton } from "@/components/team/reset-mfa-button";
import { formatDateTime, humanizeAction, timeAgo } from "@/lib/utils";

export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const page = await getPageContext();
  const member = await guard(() => getMember(page.ctx, id));
  const canManage = page.can("members.manage");
  const [roles, activity] = await Promise.all([
    canManage ? listRoles(page.ctx) : Promise.resolve([]),
    page.can("audit.view") ? listAuditLogs(page.ctx, { userId: id, pageSize: 10 }) : Promise.resolve(null),
  ]);
  const own = page.access.orgPermissions;

  return (
    <>
      <Link href="/team" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Team
      </Link>
      <div className="mb-5 flex items-center gap-3">
        <Avatar name={member.name} className="size-12 rounded-full text-base" />
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            {member.name} <Badge variant={member.status === "active" ? "success" : member.status === "invited" ? "warning" : "outline"}>{member.status}</Badge>
          </h1>
          <p className="text-sm text-muted-foreground">
            {member.email} · joined {formatDateTime(member.createdAt)} · last sign-in {member.lastLoginAt ? timeAgo(member.lastLoginAt) : "never"} ·{" "}
            two-step verification {member.mfaEnabled ? "on" : "off"}
          </p>
        </div>
        {canManage && member.mfaEnabled && member.id !== page.ctx.userId ? (
          <div className="ml-auto">
            <ResetMfaButton memberId={member.id} name={member.name} />
          </div>
        ) : null}
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-4">
          {canManage ? (
            <MemberEditor
              member={{ id: member.id, name: member.name, email: member.email, status: member.status, roleIds: member.roles.map((r) => r.id) }}
              roles={roles.map((r) => ({ id: r.id, name: r.name, description: r.description, grantable: r.permissions.every((p) => own.has(p)) }))}
              isSelf={member.id === page.ctx.userId}
            />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>Roles</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-1">
                {member.roles.map((r) => (
                  <Badge key={r.id} variant="secondary">
                    {r.name}
                  </Badge>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Assigned companies</CardTitle>
            </CardHeader>
            <CardContent>
              {member.companies.length === 0 ? (
                <p className="text-xs text-muted-foreground">Not assigned to any companies you can see. Assign from a company&apos;s Members tab.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {member.companies.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                      <Link href={`/companies/${c.id}?tab=members`} className="hover:underline">
                        {c.name}
                      </Link>
                      <span className="flex flex-wrap justify-end gap-1">
                        {c.isApprover ? <Badge variant="success">Approver</Badge> : null}
                        {c.roles.map((r) => (
                          <Badge key={r.id} variant="outline">
                            {r.name}
                          </Badge>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {activity ? (
            <Card>
              <CardHeader>
                <CardTitle>Recent actions</CardTitle>
              </CardHeader>
              <CardContent>
                {activity.items.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No recorded actions.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {activity.items.map((a) => (
                      <li key={a.id} className="flex justify-between gap-2 py-2">
                        <span>{humanizeAction(a.action)}</span>
                        <span className="text-xs text-muted-foreground">{timeAgo(a.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
