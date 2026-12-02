import { getPageContext } from "@/server/auth/page";
import { getMfaStatus } from "@/server/modules/auth/mfa";
import { listMySessions } from "@/server/modules/auth/account";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { ChangePasswordForm, MfaPanel, SessionsPanel } from "@/components/account/security-panels";

export const metadata = { title: "Account security" };

export default async function AccountSecurityPage() {
  const { ctx } = await getPageContext();
  const [mfa, sessions] = await Promise.all([getMfaStatus(ctx), listMySessions(ctx)]);
  return (
    <>
      <PageHeader title="Account security" description={`Password, two-step verification and signed-in devices for ${ctx.email}`} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Two-step verification</CardTitle>
            <CardDescription>A code from an authenticator app is required at every sign-in.</CardDescription>
          </CardHeader>
          <CardContent>
            <MfaPanel status={JSON.parse(JSON.stringify(mfa))} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Password</CardTitle>
            <CardDescription>Changing it signs you out on every other device.</CardDescription>
          </CardHeader>
          <CardContent>
            <ChangePasswordForm />
          </CardContent>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Signed-in sessions</CardTitle>
            <CardDescription>Sign out anything you don&apos;t recognise.</CardDescription>
          </CardHeader>
          <SessionsPanel sessions={JSON.parse(JSON.stringify(sessions))} />
        </Card>
      </div>
    </>
  );
}
