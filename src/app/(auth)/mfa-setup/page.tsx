import { redirect } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";
import { SignOutLink } from "@/components/auth/sign-out-link";
import { MfaSetupFlow } from "@/components/account/mfa-setup-flow";
import { getAnySession } from "@/server/auth/session";
import { safeNextPath } from "@/lib/safe-redirect";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up two-step verification" };

/** Forced enrolment for roles that require MFA (MFA_ENFORCEMENT). Nothing else in the app is reachable until done. */
export default async function MfaSetupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const target = safeNextPath(next);
  const session = await getAnySession();
  if (!session) redirect("/login");
  if (session.mfaState === "pending") redirect(`/login/mfa?next=${encodeURIComponent(target)}`);
  if (session.mfaState !== "enroll_required") redirect("/account/security");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Set up two-step verification</CardTitle>
        <CardDescription className="text-sm">Your role requires a second sign-in step. This protects ad accounts and budgets if your password is ever leaked.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <MfaSetupFlow next={target} />
        <SignOutLink />
      </CardContent>
    </Card>
  );
}
