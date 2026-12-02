import { CircleDashed, Info } from "lucide-react";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/primitives";

/**
 * Honest placeholder for modules scheduled in later phases. Lists the planned scope and any
 * prerequisites (credentials, approvals) — never shows fabricated data.
 */
export function PhasePanel({
  title,
  description,
  phase,
  scope,
  prerequisites,
}: {
  title: string;
  description: string;
  phase: number;
  scope: string[];
  prerequisites?: string[];
}) {
  return (
    <>
      <PageHeader title={title} description={description} actions={<Badge variant="outline">Scheduled · Phase {phase}</Badge>} />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader>
            <CardTitle>Planned scope</CardTitle>
            <CardDescription>This module is designed (see ARCHITECTURE.md) and will be built in Phase {phase}.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-2 sm:grid-cols-2">
              {scope.map((s) => (
                <li key={s} className="flex items-start gap-2 text-sm">
                  <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> {s}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        {prerequisites?.length ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5">
                <Info className="size-4" /> Prerequisites
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="flex list-disc flex-col gap-1.5 pl-4 text-sm text-muted-foreground">
                {prerequisites.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </>
  );
}
