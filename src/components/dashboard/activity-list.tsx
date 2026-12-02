import { humanizeAction, timeAgo } from "@/lib/utils";

export function ActivityList({
  items,
  companyNames,
}: {
  items: { id: string; action: string; actorEmail: string | null; companyId: string | null; createdAt: Date }[];
  companyNames: Map<string, string>;
}) {
  if (items.length === 0) return <p className="py-6 text-center text-xs text-muted-foreground">No activity yet.</p>;
  return (
    <ul className="divide-y">
      {items.map((a) => (
        <li key={a.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
          <div className="min-w-0">
            <p className="truncate">{humanizeAction(a.action)}</p>
            <p className="truncate text-xs text-muted-foreground">
              {a.actorEmail ?? "system"}
              {a.companyId && companyNames.get(a.companyId) ? ` · ${companyNames.get(a.companyId)}` : ""}
            </p>
          </div>
          <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(a.createdAt)}</span>
        </li>
      ))}
    </ul>
  );
}
