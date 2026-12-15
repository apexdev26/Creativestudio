import { Fragment } from "react";
import { Check, Lock } from "lucide-react";
import { getPageContext, guard } from "@/server/auth/page";
import { listRoles } from "@/server/modules/rbac/roles";
import { ALL_PERMISSIONS, ORG_LEVEL_PERMISSIONS, PERMISSIONS } from "@/server/modules/rbac/permissions";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { RoleEditor } from "@/components/settings/role-editor";
import { BrandingEditor } from "@/components/settings/branding-editor";
import { getBranding } from "@/server/modules/branding/service";
import { getEmailSettings } from "@/server/modules/email/settings";
import { EmailSettingsEditor } from "@/components/settings/email-settings-editor";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const page = await getPageContext();
  const roles = await guard(() => listRoles(page.ctx));
  const canManageRoles = page.can("roles.manage");
  const canManageSettings = page.can("settings.manage");
  const branding = canManageSettings ? { ...(await getBranding(page.ctx.organizationId)), year: new Date().getUTCFullYear() } : null;
  const emailView = canManageSettings ? await getEmailSettings(page.ctx) : null;
  const perms = ALL_PERMISSIONS.map((key) => ({ key, ...PERMISSIONS[key] }));
  const categories = [...new Set(perms.map((p) => p.category))];

  return (
    <>
      <PageHeader
        title="Settings"
        description={canManageSettings ? "Branding, email delivery, roles & permissions for your organization" : "Roles & permissions for your organization"}
        actions={canManageRoles ? <RoleEditor permissions={perms} ownPermissions={[...page.access.orgPermissions]} /> : null}
      />
      {branding ? (
        <Card className="mb-4" id="branding">
          <CardHeader>
            <CardTitle>Branding</CardTitle>
            <CardDescription>Logo, application name, company name and footer copyright. Only users who can manage organization settings (the Super Administrator by default) can change these.</CardDescription>
          </CardHeader>
          <CardContent>
            <BrandingEditor initial={branding} />
          </CardContent>
        </Card>
      ) : null}
      {emailView && branding ? (
        <Card className="mb-4" id="email">
          <CardHeader>
            <CardTitle>Email delivery</CardTitle>
            <CardDescription>
              The SMTP server used to send invitations, password resets and notifications. Settings saved here take priority; if none are saved (or they are
              switched off), the server&apos;s environment variables are used — e.g. <code>EMAIL_DRIVER</code>, <code>SMTP_URL</code> /{" "}
              <code>RESEND_API_KEY</code> and <code>EMAIL_FROM</code> set in Vercel.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmailSettingsEditor initial={JSON.parse(JSON.stringify(emailView))} appName={branding.appName} adminEmail={page.ctx.email} />
          </CardContent>
        </Card>
      ) : null}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Roles</CardTitle>
          <CardDescription>
            System roles are maintained by the platform. Roles can be granted organization-wide or for a single company (from the company&apos;s Members tab).
            Permissions marked <Lock className="inline size-3" /> only take effect organization-wide.
          </CardDescription>
        </CardHeader>
        <Table>
          <THead>
            <TR>
              <TH>Role</TH>
              <TH className="hidden md:table-cell">Description</TH>
              <TH>Members</TH>
              <TH>Permissions</TH>
              {canManageRoles ? <TH className="text-right">Actions</TH> : null}
            </TR>
          </THead>
          <TBody>
            {roles.map((r) => (
              <TR key={r.id}>
                <TD className="font-medium">
                  {r.name} {r.isSystem ? <Badge variant="outline">System</Badge> : <Badge>Custom</Badge>}
                </TD>
                <TD className="hidden max-w-md text-muted-foreground md:table-cell">{r.description}</TD>
                <TD className="tabular-nums">{r.memberCount}</TD>
                <TD className="tabular-nums">
                  {r.permissions.length}/{ALL_PERMISSIONS.length}
                </TD>
                {canManageRoles ? (
                  <TD className="text-right">
                    {!r.isSystem ? <RoleEditor permissions={perms} ownPermissions={[...page.access.orgPermissions]} role={r} /> : <span className="text-xs text-muted-foreground">Read-only</span>}
                  </TD>
                ) : null}
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Permission matrix</CardTitle>
        </CardHeader>
        <Table>
          <THead>
            <TR>
              <TH className="sticky left-0 bg-card">Permission</TH>
              {roles.map((r) => (
                <TH key={r.id} className="text-center">
                  {r.name}
                </TH>
              ))}
            </TR>
          </THead>
          <TBody>
            {categories.map((cat) => (
              <Fragment key={cat}>
                <TR className="bg-muted/40 hover:bg-muted/40">
                  <TD colSpan={roles.length + 1} className="py-1.5 text-xs font-semibold">
                    {cat}
                  </TD>
                </TR>
                {perms
                  .filter((p) => p.category === cat)
                  .map((p) => (
                    <TR key={p.key}>
                      <TD className="sticky left-0 bg-card">
                        <span className="flex items-center gap-1 text-sm">
                          {p.description} {ORG_LEVEL_PERMISSIONS.includes(p.key) ? <Lock className="size-3 text-muted-foreground" aria-label="Organization-level" /> : null}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">{p.key}</span>
                      </TD>
                      {roles.map((r) => (
                        <TD key={r.id} className="text-center">
                          {r.permissions.includes(p.key) ? <Check className="mx-auto size-4 text-success" aria-label="Granted" /> : <span className="text-muted-foreground/40">·</span>}
                        </TD>
                      ))}
                    </TR>
                  ))}
              </Fragment>
            ))}
          </TBody>
        </Table>
      </Card>
    </>
  );
}
