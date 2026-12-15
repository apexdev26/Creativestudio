import { ForgotPasswordForm } from "@/components/auth/password-reset-forms";
import { emailAvailable } from "@/server/modules/email/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset password" };

export default async function ForgotPasswordPage() {
  return <ForgotPasswordForm emailConfigured={await emailAvailable(null)} />;
}
