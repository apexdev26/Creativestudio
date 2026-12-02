import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-center">
      <p className="text-sm font-medium text-muted-foreground">404</p>
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="max-w-sm text-sm text-muted-foreground">This page doesn&apos;t exist or you don&apos;t have access to it.</p>
      <Link href="/dashboard" className="mt-2 text-sm text-primary hover:underline">
        Back to dashboard
      </Link>
    </div>
  );
}
