import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { SignOutLink } from "@/components/auth/sign-out-link";
import { getAnySession } from "@/server/auth/session";
import { safeNextPath } from "@/lib/safe-redirect";

export const dynamic = "force-dynamic";
export const metadata = { title: "Two-step verification" };

export default async function MfaLoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const target = safeNextPath(next);
  const session = await getAnySession();
  if (!session) redirect(`/login?next=${encodeURIComponent(target)}`);
  if (session.mfaState !== "pending") redirect(target);
  return (
    <AuthForm
      title="Two-step verification"
      description={`Enter the 6-digit code from your authenticator app for ${session.email}. Lost your phone? Enter one of your recovery codes instead.`}
      endpoint="/api/auth/mfa/verify"
      submitLabel="Verify"
      redirectTo={target}
      fields={[{ name: "code", label: "Code", autoComplete: "one-time-code", inputMode: "text", hint: "6-digit code, or a recovery code like abcde-fghij" }]}
      footer={<SignOutLink label="Use a different account" />}
    />
  );
}
