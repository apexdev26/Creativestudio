import Link from "next/link";
import { AuthForm } from "@/components/auth/auth-form";
import { getInvitation } from "@/server/modules/auth/service";
import { getInstallationBranding } from "@/server/modules/branding/service";
import { Alert, Card, CardContent } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";
export const metadata = { title: "Accept invitation" };

export default async function AcceptInvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const invite = token && token.length <= 200 ? await getInvitation(token) : null;
  if (!invite || !token) {
    return (
      <Card>
        <CardContent className="flex flex-col gap-3 p-6">
          <Alert variant="error">This invitation link is invalid or has expired.</Alert>
          <p className="text-sm text-muted-foreground">Ask your administrator to resend the invitation.</p>
          <Link href="/login" className="text-sm text-primary hover:underline">
            Go to sign in
          </Link>
        </CardContent>
      </Card>
    );
  }
  return (
    <AuthForm
      title={`Join ${(await getInstallationBranding()).companyName}`}
      description={`You were invited as ${invite.email}. Choose a password to activate your account.`}
      endpoint="/api/auth/accept-invite"
      submitLabel="Activate account"
      extra={{ token }}
      fields={[
        { name: "name", label: "Your name", autoComplete: "name", defaultValue: invite.name },
        { name: "password", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 12 characters with letters and numbers." },
      ]}
    />
  );
}
