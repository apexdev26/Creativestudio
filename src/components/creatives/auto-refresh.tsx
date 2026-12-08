"use client";
import * as React from "react";
import { useRouter } from "next/navigation";

/**
 * Re-renders the server page periodically while background work is running. Each tick also nudges
 * the job worker (needed on serverless hosts, where nothing else processes the queue; a no-op elsewhere).
 */
export function AutoRefresh({ intervalMs = 5000 }: { intervalMs?: number }) {
  const router = useRouter();
  React.useEffect(() => {
    const kick = () => fetch("/api/ai/worker/kick", { method: "POST" }).catch(() => undefined);
    void kick();
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void kick();
      router.refresh();
    }, intervalMs);
    return () => clearInterval(t);
  }, [router, intervalMs]);
  return null;
}
