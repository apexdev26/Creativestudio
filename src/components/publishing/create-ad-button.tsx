"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api-client";

/** Creates an ad draft from an approved creative and opens the publishing wizard. */
export function CreateAdButton({ creativeId, size = "sm", label = "Create ad" }: { creativeId: string; size?: "sm" | "default"; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div>
      <Button
        size={size}
        className="w-full"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const d = await api<{ id: string }>("/api/publish/drafts", { method: "POST", body: { creativeId } });
            router.push(`/publishing/${d.id}`);
          } catch (e) {
            setError(e instanceof ApiError ? e.message : "Failed");
            setBusy(false);
          }
        }}
      >
        {busy ? <LoaderCircle className="animate-spin" /> : <Send />} {label}
      </Button>
      {error ? <p className="mt-1 text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
