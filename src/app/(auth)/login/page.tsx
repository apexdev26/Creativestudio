import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { isSetupComplete, selfSignupEnabled } from "@/server/modules/auth/service";
import { getCurrentContext } from "@/server/auth/session";
import { safeNextPath } from "@/lib/safe-redirect";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string }> }) {
  if (!(await isSetupComplete())) redirect("/setup");
  const { next, reset } = await searchParams;
  const target = safeNextPath(next);
  if (await getCurrentContext()) redirect(target);
  return (
    <AuthForm
      title="Sign in"
      description={reset ? "Your password was changed. Sign in with the new password." : "Use the email and password for your Apex account."}
      endpoint="/api/auth/login"
      submitLabel="Sign in"
      redirectTo={target}
      fields={[
        { name: "email", label: "Email", type: "email", autoComplete: "email" },
        { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
      ]}
      footer={
        <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
          <Link href="/forgot-password" className="hover:text-foreground hover:underline">
            Forgot your password?
          </Link>
          {selfSignupEnabled() ? (
            <span>
              New here?{" "}
              <Link href="/signup" className="font-medium text-primary hover:underline">
                Create an account
              </Link>
            </span>
          ) : null}
        </div>
      }
    />
  );
}
