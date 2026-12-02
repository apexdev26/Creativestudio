import { ResetPasswordForm } from "@/components/auth/password-reset-forms";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <ResetPasswordForm token={token && token.length <= 200 ? token : ""} />;
}
