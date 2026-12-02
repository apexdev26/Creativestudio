import { ForgotPasswordForm } from "@/components/auth/password-reset-forms";
import { emailEnabled } from "@/server/modules/email/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm emailConfigured={emailEnabled()} />;
}
