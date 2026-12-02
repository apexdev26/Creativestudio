import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { isSetupComplete } from "@/server/modules/auth/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up your organization" };

/** First-run only: disabled permanently once any user exists. */
export default async function SetupPage() {
  if (await isSetupComplete()) redirect("/login");
  return (
    <AuthForm
      title="Set up your organization"
      description="Create the organization and its first Super Administrator. This page is only available once."
      endpoint="/api/auth/setup"
      submitLabel="Create organization"
      fields={[
        { name: "organizationName", label: "Organization name", autoComplete: "organization" },
        { name: "name", label: "Your name", autoComplete: "name" },
        { name: "email", label: "Email", type: "email", autoComplete: "email" },
        { name: "password", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 12 characters with letters and numbers." },
      ]}
    />
  );
}
