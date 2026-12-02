import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { isSetupComplete, selfSignupEnabled } from "@/server/modules/auth/service";
import { getCurrentContext } from "@/server/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create account" };

export default async function SignupPage() {
  if (!(await isSetupComplete())) redirect("/setup");
  if (!selfSignupEnabled()) redirect("/login");
  if (await getCurrentContext()) redirect("/dashboard");
  return (
    <AuthForm
      title="Create an account"
      description="An administrator will review your request and give you access."
      endpoint="/api/auth/signup"
      submitLabel="Create account"
      successMessage="Request sent. You'll be able to sign in once an administrator approves your account."
      fields={[
        { name: "name", label: "Your name", autoComplete: "name" },
        { name: "email", label: "Email", type: "email", autoComplete: "email" },
        { name: "password", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 12 characters with letters and numbers." },
      ]}
      footer={
        <Link href="/login" className="text-center text-xs text-muted-foreground hover:text-foreground hover:underline">
          Already have an account? Sign in
        </Link>
      }
    />
  );
}
