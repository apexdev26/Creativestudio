"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, EmptyState } from "@/components/ui/primitives";
import { api } from "@/lib/api-client";
import { cn, timeAgo } from "@/lib/utils";

type N = { id: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string };

export function NotificationList({ items }: { items: N[] }) {
  const router = useRouter();
  const markAll = async () => {
    await api("/api/notifications/read", { method: "POST", body: {} });
    router.refresh();
  };
  const markOne = async (id: string) => {
    await api("/api/notifications/read", { method: "POST", body: { ids: [id] } });
    router.refresh();
  };
  if (items.length === 0) return <EmptyState icon={<Bell />} title="You're all caught up" description="Assignments, approvals and publishing updates will appear here." />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={markAll} disabled={items.every((i) => i.readAt)}>
          Mark all as read
        </Button>
      </div>
      <Card className="divide-y">
        {items.map((n) => (
          <div key={n.id} className={cn("flex items-start gap-3 p-4", !n.readAt && "bg-primary/4")}>
            <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} aria-label={n.readAt ? "Read" : "Unread"} />
            <div className="min-w-0 flex-1">
              {n.link ? (
                <Link href={n.link} onClick={() => !n.readAt && markOne(n.id)} className="text-sm font-medium hover:underline">
                  {n.title}
                </Link>
              ) : (
                <p className="text-sm font-medium">{n.title}</p>
              )}
              {n.body ? <p className="text-sm text-muted-foreground">{n.body}</p> : null}
              <p className="mt-0.5 text-xs text-muted-foreground">{timeAgo(n.createdAt)}</p>
            </div>
            {!n.readAt ? (
              <Button variant="ghost" size="sm" onClick={() => markOne(n.id)}>
                Mark read
              </Button>
            ) : null}
          </div>
        ))}
      </Card>
    </div>
  );
}
