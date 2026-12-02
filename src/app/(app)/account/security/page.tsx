import { getPageContext } from "@/server/auth/page";
import { listMySessions } from "@/server/modules/auth/account";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";
import { ChangePasswordForm, SessionsPanel } from "@/components/account/security-panels";

export const metadata = { title: "Account security" };

export default async function AccountSecurityPage() {
  const { ctx } = await getPageContext();
  const sessions = await listMySessions(ctx);
  return (
    <>
      <PageHeader title="Account security" description={`Password and signed-in devices for ${ctx.email}`} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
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
