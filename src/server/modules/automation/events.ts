import "server-only";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { automationRuns, automationWorkflows, type AutomationEvent } from "@/server/db/schema";
import { insertJob } from "@/server/modules/ai/queue";

export interface EventPayload {
  companyId: string | null;
  actorId?: string | null;
  creativeId?: string;
  requestId?: string;
  draftId?: string;
  [k: string]: unknown;
}

/**
 * Fan an application event out to matching enabled workflows (one queued run + job each).
 * Never throws into the caller: automation must not break the action that triggered it.
 */
export async function emitAutomationEvent(organizationId: string, event: AutomationEvent, payload: EventPayload) {
  try {
    const db = await getDb();
    const wfs = await db
      .select({ id: automationWorkflows.id, companyId: automationWorkflows.companyId })
      .from(automationWorkflows)
      .where(
        and(
          eq(automationWorkflows.organizationId, organizationId),
          eq(automationWorkflows.isEnabled, true),
          isNull(automationWorkflows.deletedAt),
          sql`${automationWorkflows.trigger}->>'type' = 'event' and ${automationWorkflows.trigger}->>'event' = ${event}`,
          payload.companyId ? or(isNull(automationWorkflows.companyId), eq(automationWorkflows.companyId, payload.companyId)) : isNull(automationWorkflows.companyId),
        ),
      );
    for (const wf of wfs) await enqueueRun(organizationId, wf.id, "event", { event, ...payload }, payload.companyId ?? wf.companyId, null);
    return wfs.length;
  } catch (e) {
    console.error("[automation] emit failed", event, e);
    return 0;
  }
}

export async function enqueueRun(organizationId: string, workflowId: string, triggerType: "event" | "schedule" | "manual", payload: Record<string, unknown>, companyId: string | null, triggeredBy: string | null) {
  const db = await getDb();
  const [run] = await db.insert(automationRuns).values({ organizationId, workflowId, companyId, triggerType, triggerPayload: payload, status: "queued", triggeredBy }).returning();
  await insertJob({ organizationId, companyId, createdBy: null, jobType: "automation.run", input: { runId: run!.id }, maxAttempts: 1 });
  return run!;
}
