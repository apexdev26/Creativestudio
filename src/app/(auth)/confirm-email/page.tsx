import { ConfirmEmailForm } from "@/components/auth/confirm-email-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Confirm new email" };

export default async function ConfirmEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <ConfirmEmailForm token={token && token.length <= 200 ? token : ""} />;
}