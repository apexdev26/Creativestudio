"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, TBody, TD, TH, THead, TR, Table } from "@/components/ui/primitives";
import { api, ApiError } from "@/lib/api-client";
import { timeAgo } from "@/lib/utils";

export interface JobRow {
  id: string;
  jobType: string;
  companyName: string | null;
  status: string;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  runAfter: string;
  output: Record<string, unknown> | null;
}

const VARIANT: Record<string, "success" | "warning" | "destructive" | "outline" | "secondary"> = {
  completed: "success",
  processing: "secondary",
  queued: "warning",
  pending: "warning",
  failed: "destructive",
  cancelled: "outline",
};

export function JobsTable({ rows }: { rows: JobRow[] }) {
  const router = useRouter();
  const active = rows.some((r) => ["queued", "processing", "pending"].includes(r.status));
  React.useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [active, router]);

  async function act(id: string, what: "retry" | "cancel") {
    await api(`/api/ai/jobs/${id}/${what}`, { method: "POST" }).catch((e) => alert(e instanceof ApiError ? e.message : "Failed"));
    router.refresh();
  }

  if (rows.length === 0) return <EmptyState title="No jobs yet" description="Image generation and bulk ad-copy runs appear here." />;
  return (
    <Table>
      <THead>
        <TR>
          <TH>Job</TH>
          <TH>Company</TH>
          <TH>Status</TH>
          <TH className="hidden md:table-cell">Attempts</TH>
          <TH className="hidden md:table-cell">Created</TH>
          <TH>Output</TH>
          <TH className="text-right">Actions</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((j) => {
          const images = ((j.output?.images as { index: number }[] | undefined) ?? []).slice(0, 4);
          const variations = (j.output?.variations as unknown[] | undefined)?.length;
          return (
            <TR key={j.id}>
              <TD>
                <p className="text-sm font-medium">{j.jobType === "ai.image" ? "Image generation" : j.jobType === "ai.ad_copy" ? "Ad copy" : j.jobType}</p>
                <p className="font-mono text-[10px] text-muted-foreground">{j.id.slice(0, 8)}</p>
              </TD>
              <TD className="text-xs">{j.companyName ?? "—"}</TD>
              <TD>
                <Badge variant={VARIANT[j.status] ?? "secondary"}>{j.status}</Badge>
                {j.status === "queued" && j.attempts > 0 ? <p className="mt-0.5 text-[10px] text-muted-foreground">retry {timeAgo(j.runAfter).replace(" ago", "")}</p> : null}
                {j.error ? <p className="mt-1 max-w-xs text-[11px] text-destructive">{j.error}</p> : null}
              </TD>
              <TD className="hidden text-xs md:table-cell">
                {j.attempts}/{j.maxAttempts}
              </TD>
              <TD className="hidden text-xs text-muted-foreground md:table-cell">{timeAgo(j.createdAt)}</TD>
              <TD>
                {images.length ? (
                  <div className="flex gap-1">
                    {images.map((i) => (
                      <a key={i.index} href={`/api/ai/jobs/${j.id}/images/${i.index}`} target="_blank" rel="noopener noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/api/ai/jobs/${j.id}/images/${i.index}`} alt={`Generated ${i.index + 1}`} className="size-12 rounded border object-cover" />
                      </a>
                    ))}
                  </div>
                ) : variations ? (
                  <span className="text-xs">{variations} variations</span>
                ) : (
                  <span className="text-xs text-muted-foreground">—</span>
                )}
              </TD>
              <TD className="text-right">
                {["failed", "cancelled"].includes(j.status) ? (
                  <Button variant="ghost" size="sm" onClick={() => act(j.id, "retry")}>
                    <RotateCcw /> Retry
                  </Button>
                ) : null}
                {["queued", "pending"].includes(j.status) ? (
                  <Button variant="ghost" size="sm" onClick={() => act(j.id, "cancel")}>
                    <X /> Cancel
                  </Button>
                ) : null}
              </TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}
