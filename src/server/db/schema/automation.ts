import { sql } from "drizzle-orm";
import { boolean, check, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations, timestamps, users } from "./core";
import { companies } from "./companies";

export const AUTOMATION_EVENTS = [
  "creative_request.created",
  "creative.generated",
  "creative.submitted",
  "creative.approved",
  "creative.rejected",
  "creative.revision_requested",
  "ad.published",
  "approval.overdue",
] as const;
export type AutomationEvent = (typeof AUTOMATION_EVENTS)[number];

export interface ScheduleSpec {
  frequency: "daily" | "weekly" | "monthly";
  /** Hour of day in UTC (0–23). */
  hour: number;
  /** 0 = Sunday … 6 = Saturday (weekly). */
  weekday?: number;
  /** 1–28 (monthly). */
  dayOfMonth?: number;
}

export type AutomationTrigger = { type: "event"; event: AutomationEvent } | { type: "schedule"; schedule: ScheduleSpec } | { type: "manual" };

export interface AutomationAction {
  type: string;
  params: Record<string, unknown>;
}

/** Configurable workflows (requirements: automation_workflows). company_id NULL = all companies in scope. */
export const automationWorkflows = pgTable(
  "automation_workflows",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    templateKey: text("template_key"),
    trigger: jsonb("trigger").$type<AutomationTrigger>().notNull(),
    actions: jsonb("actions").$type<AutomationAction[]>().notNull(),
    isEnabled: boolean("is_enabled").notNull().default(true),
    /** Spend-affecting automatic actions (pause / budget decrease). Off unless an authorised user enables it. */
    allowsSpendChanges: boolean("allows_spend_changes").notNull().default(false),
    spendEnabledBy: uuid("spend_enabled_by").references(() => users.id, { onDelete: "set null" }),
    spendEnabledAt: timestamp("spend_enabled_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    /** Runs execute with this user's current permissions (re-checked every run). */
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("automation_workflows_org_idx").on(t.organizationId, t.isEnabled), index("automation_workflows_next_run_idx").on(t.nextRunAt)],
);

export const RUN_STATUSES = ["queued", "running", "succeeded", "partial", "failed", "skipped"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export interface RunStep {
  type: string;
  status: "succeeded" | "failed" | "skipped";
  message: string;
  output?: Record<string, unknown>;
  startedAt: string;
  finishedAt: string;
}

/** Execution history (requirements: automation_runs). */
export const automationRuns = pgTable(
  "automation_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    workflowId: uuid("workflow_id")
      .notNull()
      .references(() => automationWorkflows.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    triggerType: text("trigger_type").$type<"event" | "schedule" | "manual">().notNull(),
    triggerPayload: jsonb("trigger_payload").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").$type<RunStatus>().notNull().default("queued"),
    steps: jsonb("steps").$type<RunStep[]>().notNull().default([]),
    /** Files produced (e.g. PDF report storage keys) — served through an access-checked route. */
    artifacts: jsonb("artifacts").$type<{ key: string; filename: string; mimeType: string }[]>().notNull().default([]),
    error: text("error"),
    triggeredBy: uuid("triggered_by").references(() => users.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("automation_runs_workflow_idx").on(t.workflowId, t.createdAt.desc()),
    index("automation_runs_org_idx").on(t.organizationId, t.createdAt.desc()),
    check("automation_runs_status_chk", sql`${t.status} in ('queued','running','succeeded','partial','failed','skipped')`),
  ],
);

export const RECOMMENDATION_KINDS = ["pause_ad", "pause_campaign", "budget_decrease", "budget_increase", "refresh_creative", "investigate"] as const;
export type RecommendationKind = (typeof RECOMMENDATION_KINDS)[number];

/** Performance recommendations awaiting a human decision (or auto-applied under guardrails). */
export const automationRecommendations = pgTable(
  "automation_recommendations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    workflowId: uuid("workflow_id").references(() => automationWorkflows.id, { onDelete: "set null" }),
    runId: uuid("run_id").references(() => automationRuns.id, { onDelete: "set null" }),
    source: text("source").$type<"rule" | "ai">().notNull(),
    kind: text("kind").$type<RecommendationKind>().notNull(),
    level: text("level").$type<"campaign" | "adset" | "ad" | "creative" | "company">().notNull(),
    /** Local id of the campaign / ad set / ad (null for AI suggestions that don't map to an object). */
    targetId: uuid("target_id"),
    targetName: text("target_name").notNull(),
    params: jsonb("params").$type<Record<string, unknown>>().notNull().default({}),
    rationale: text("rationale").notNull(),
    metrics: jsonb("metrics").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").$type<"open" | "applied" | "dismissed" | "expired" | "failed">().notNull().default("open"),
    autoApplied: boolean("auto_applied").notNull().default(false),
    resultMessage: text("result_message"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("automation_recs_org_status_idx").on(t.organizationId, t.status, t.createdAt.desc()),
    check("automation_recs_status_chk", sql`${t.status} in ('open','applied','dismissed','expired','failed')`),
  ],
);
