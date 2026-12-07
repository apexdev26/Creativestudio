import { sql } from "drizzle-orm";
import { boolean, check, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organizations, timestamps, users } from "./core";
import { companies } from "./companies";

export const AI_PROVIDERS = ["openai", "anthropic", "gemini", "leonardo"] as const;
export type AiProviderKey = (typeof AI_PROVIDERS)[number];
export const AI_TASKS = ["text", "image", "analysis"] as const;
export type AiTask = (typeof AI_TASKS)[number];

export interface ProviderLimits {
  /** Estimated USD spend allowed per calendar month (UTC). null = no cap. */
  monthlyBudgetUsd: number | null;
  /** Max requests per minute across the organization. null = no cap. */
  requestsPerMinute: number | null;
}

/** One provider credential per organization (requirements: ai_api_configurations). */
export const aiProviderConfigs = pgTable(
  "ai_provider_configs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    providerKey: text("provider_key").$type<AiProviderKey>().notNull(),
    /** The key itself lives in secret_vault (owner_type 'ai_provider', RLS-protected). */
    apiKeyLast4: text("api_key_last4"),
    isEnabled: boolean("is_enabled").notNull().default(true),
    isDefault: boolean("is_default").notNull().default(false),
    /** Default model id per task, chosen from discovered models. */
    defaultModels: jsonb("default_models").$type<Partial<Record<AiTask, string>>>().notNull().default({}),
    limits: jsonb("limits").$type<ProviderLimits>().notNull().default({ monthlyBudgetUsd: null, requestsPerMinute: null }),
    status: text("status").$type<"untested" | "ok" | "error">().notNull().default("untested"),
    lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    unique("ai_provider_configs_org_provider_uq").on(t.organizationId, t.providerKey),
    check("ai_provider_key_chk", sql`${t.providerKey} in ('openai','anthropic','gemini','leonardo')`),
  ],
);

/** Models discovered from each provider (or added manually), with optional pricing for cost estimates. */
export const aiModels = pgTable(
  "ai_models",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    providerKey: text("provider_key").$type<AiProviderKey>().notNull(),
    modelId: text("model_id").notNull(),
    displayName: text("display_name"),
    capabilities: text("capabilities").array().$type<AiTask[]>().notNull().default(sql`'{}'::text[]`),
    /** USD per 1M tokens (text) — null when unknown; cost estimates then show as unavailable. */
    inputPricePerM: doublePrecision("input_price_per_m"),
    outputPricePerM: doublePrecision("output_price_per_m"),
    /** USD per generated image. */
    imagePrice: doublePrecision("image_price"),
    isEnabled: boolean("is_enabled").notNull().default(true),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("ai_models_org_provider_model_uq").on(t.organizationId, t.providerKey, t.modelId)],
);

export const AI_JOB_STATUSES = ["pending", "queued", "processing", "completed", "failed", "cancelled"] as const;
export type AiJobStatus = (typeof AI_JOB_STATUSES)[number];

/**
 * Durable background job queue (Postgres-backed; workers claim rows with FOR UPDATE SKIP LOCKED).
 * Used for AI generation now and creative/automation work in later phases.
 */
export const aiGenerationJobs = pgTable(
  "ai_generation_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    jobType: text("job_type").notNull(),
    providerKey: text("provider_key").$type<AiProviderKey>(),
    model: text("model"),
    status: text("status").$type<AiJobStatus>().notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    output: jsonb("output").$type<Record<string, unknown>>(),
    error: text("error"),
    idempotencyKey: text("idempotency_key").unique(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("ai_jobs_claim_idx").on(t.status, t.runAfter),
    index("ai_jobs_org_created_idx").on(t.organizationId, t.createdAt.desc()),
    check("ai_job_status_chk", sql`${t.status} in ('pending','queued','processing','completed','failed','cancelled')`),
  ],
);

export const aiUsageRecords = pgTable(
  "ai_usage_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    jobId: uuid("job_id").references(() => aiGenerationJobs.id, { onDelete: "set null" }),
    providerKey: text("provider_key").$type<AiProviderKey>().notNull(),
    model: text("model").notNull(),
    taskType: text("task_type").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    images: integer("images").notNull().default(0),
    /** Estimated USD; null when model pricing is unknown. */
    costUsd: doublePrecision("cost_usd"),
    latencyMs: integer("latency_ms"),
    status: text("status").$type<"success" | "failure" | "refused">().notNull().default("success"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_usage_org_provider_created_idx").on(t.organizationId, t.providerKey, t.createdAt)],
);
