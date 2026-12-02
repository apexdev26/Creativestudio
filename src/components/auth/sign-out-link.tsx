"use client";
import { api } from "@/lib/api-client";

/** Ends the (possibly half-finished) session and returns to the sign-in page. */
export function SignOutLink({ label = "Sign out" }: { label?: string }) {
  return (
    <button
      type="button"
      className="text-center text-xs text-muted-foreground hover:text-foreground hover:underline"
      onClick={async () => {
        await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
        window.location.href = "/login";
      }}
    >
      {label}
    </button>
  );
}
