import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { getDb } from "@/server/db/client";
import { aiModels, aiProviderConfigs, aiUsageRecords, companies, type AiProviderKey, type AiTask } from "@/server/db/schema";
import { AppError, badRequest } from "@/server/http/errors";
import { loadProvider } from "./config";
import { AiProviderError, type AiAdapter, type Usage } from "./providers/types";
import { PROVIDER_INFO } from "./providers/registry";

export interface RunOptions {
  providerKey?: AiProviderKey;
  model?: string;
  companyId?: string | null;
  userId?: string | null;
  jobId?: string | null;
}

function monthStart() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

/**
 * Pick provider + model for a task: explicit choice → company's preferred provider → org default →
 * first enabled provider with a default model for the task.
 */
export async function resolveProvider(organizationId: string, task: AiTask, opts: RunOptions) {
  const db = await getDb();
  const configs = await db.select().from(aiProviderConfigs).where(and(eq(aiProviderConfigs.organizationId, organizationId), eq(aiProviderConfigs.isEnabled, true)));
  const supports = (p: AiProviderKey) => PROVIDER_INFO[p].tasks.includes(task);
  let providerKey = opts.providerKey;
  if (!providerKey && opts.companyId) {
    const [c] = await db.select({ p: companies.preferredAiProvider }).from(companies).where(and(eq(companies.id, opts.companyId), eq(companies.organizationId, organizationId)));
    const pref = c?.p as AiProviderKey | null | undefined;
    if (pref && supports(pref) && configs.some((x) => x.providerKey === pref && x.defaultModels[task])) providerKey = pref;
  }
  providerKey ??=
    configs.find((x) => x.isDefault && supports(x.providerKey) && x.defaultModels[task])?.providerKey ??
    configs.find((x) => supports(x.providerKey) && x.defaultModels[task])?.providerKey;
  if (!providerKey) throw new AppError("integration_not_configured", `No AI provider is configured for ${task} tasks. Add a provider and choose a default ${task} model in AI Integrations.`);
  if (!supports(providerKey)) throw badRequest(`${PROVIDER_INFO[providerKey].name} does not support ${task} tasks.`);
  const config = configs.find((x) => x.providerKey === providerKey);
  if (!config) throw new AppError("integration_not_configured", `${PROVIDER_INFO[providerKey].name} is not connected or is disabled.`);
  const model = opts.model ?? config.defaultModels[task];
  if (!model) throw badRequest(`Choose a default ${task} model for ${PROVIDER_INFO[providerKey].name} in AI Integrations.`);
  const known = await db.select().from(aiModels).where(and(eq(aiModels.organizationId, organizationId), eq(aiModels.providerKey, providerKey)));
  const m = known.find((k) => k.modelId === model);
  if (known.length && (!m || !m.isEnabled)) throw badRequest(`Model "${model}" is not enabled for ${PROVIDER_INFO[providerKey].name}.`);
  if (m && !m.capabilities.includes(task)) throw badRequest(`Model "${model}" is not marked as supporting ${task} tasks.`);
  return { providerKey, model, config, pricing: m ?? null };
}

/** Enforce per-provider monthly budget and requests-per-minute caps before calling out. */
export async function enforceLimits(organizationId: string, providerKey: AiProviderKey, limits: { monthlyBudgetUsd: number | null; requestsPerMinute: number | null }) {
  const db = await getDb();
  const name = PROVIDER_INFO[providerKey].name;
  if (limits.requestsPerMinute) {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(aiUsageRecords)
      .where(and(eq(aiUsageRecords.organizationId, organizationId), eq(aiUsageRecords.providerKey, providerKey), gte(aiUsageRecords.createdAt, new Date(Date.now() - 60_000))));
    if ((r?.n ?? 0) >= limits.requestsPerMinute) throw new AppError("rate_limited", `${name} request limit (${limits.requestsPerMinute}/min) reached. Try again shortly.`, { retryAfterSec: 30 });
  }
  if (limits.monthlyBudgetUsd !== null && limits.monthlyBudgetUsd !== undefined) {
    const spent = await monthlySpend(organizationId, providerKey);
    if (spent >= limits.monthlyBudgetUsd) {
      throw new AppError("rate_limited", `${name} monthly budget ($${limits.monthlyBudgetUsd.toFixed(2)}) has been reached. An administrator can raise it in AI Integrations.`);
    }
  }
}

export async function monthlySpend(organizationId: string, providerKey?: AiProviderKey) {
  const db = await getDb();
  const conds = [eq(aiUsageRecords.organizationId, organizationId), gte(aiUsageRecords.createdAt, monthStart())];
  if (providerKey) conds.push(eq(aiUsageRecords.providerKey, providerKey));
  const [r] = await db.select({ v: sql<number>`coalesce(sum(${aiUsageRecords.costUsd}), 0)::float8` }).from(aiUsageRecords).where(and(...conds));
  return r?.v ?? 0;
}

export function estimateCost(p: { inputPricePerM: number | null; outputPricePerM: number | null; imagePrice: number | null } | null, usage: Usage, images = 0): number | null {
  if (!p) return null;
  let cost = 0;
  let known = false;
  if (p.inputPricePerM !== null && p.outputPricePerM !== null && (usage.inputTokens || usage.outputTokens)) {
    cost += (usage.inputTokens * p.inputPricePerM + usage.outputTokens * p.outputPricePerM) / 1_000_000;
    known = true;
  }
  if (images) {
    if (p.imagePrice === null) return known ? cost : null;
    cost += images * p.imagePrice;
    known = true;
  }
  return known ? Math.round(cost * 1e6) / 1e6 : null;
}

/** Map provider errors to API errors (sanitised; never includes keys). */
export function toAppError(e: unknown): never {
  if (e instanceof AiProviderError) {
    const details = { provider: e.provider, kind: e.kind, status: e.status, detail: e.detail };
    if (e.kind === "rate_limit") throw new AppError("rate_limited", e.message, details);
    if (e.kind === "bad_request" || e.kind === "unsupported") throw new AppError("bad_request", e.message, details);
    if (e.kind === "refusal") throw new AppError("upstream_error", `${e.message} Try rephrasing the request.`, details);
    throw new AppError("upstream_error", e.message, details);
  }
  throw e;
}

/**
 * Execute one provider call with limit checks, latency measurement and usage/cost recording
 * (recorded for failures too, so rate limits count attempts).
 */
export async function runAi<T extends { usage: Usage; model: string }>(
  organizationId: string,
  task: AiTask,
  taskType: string,
  opts: RunOptions,
  fn: (adapter: AiAdapter, model: string) => Promise<T>,
  countImages: (r: T) => number = () => 0,
): Promise<T & { providerKey: AiProviderKey; costUsd: number | null }> {
  const { providerKey, model, config, pricing } = await resolveProvider(organizationId, task, opts);
  await enforceLimits(organizationId, providerKey, config.limits);
  const { adapter } = await loadProvider(organizationId, providerKey);
  const db = await getDb();
  const started = Date.now();
  try {
    const result = await fn(adapter, model);
    const images = countImages(result);
    const costUsd = estimateCost(pricing, result.usage, images);
    await db.insert(aiUsageRecords).values({
      organizationId,
      companyId: opts.companyId ?? null,
      userId: opts.userId ?? null,
      jobId: opts.jobId ?? null,
      providerKey,
      model,
      taskType,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      images,
      costUsd,
      latencyMs: Date.now() - started,
      status: "success",
    });
    return { ...result, providerKey, costUsd };
  } catch (e) {
    await db.insert(aiUsageRecords).values({
      organizationId,
      companyId: opts.companyId ?? null,
      userId: opts.userId ?? null,
      jobId: opts.jobId ?? null,
      providerKey,
      model,
      taskType,
      latencyMs: Date.now() - started,
      status: e instanceof AiProviderError && e.kind === "refusal" ? "refused" : "failure",
    });
    if (e instanceof AiProviderError && e.kind === "auth") {
      await db.update(aiProviderConfigs).set({ status: "error", lastError: e.message }).where(eq(aiProviderConfigs.id, config.id));
    }
    return toAppError(e);
  }
}

/** Usage summary for the AI Integrations page (current month, by provider/model). */
export async function usageSummary(organizationId: string) {
  const db = await getDb();
  return db
    .select({
      providerKey: aiUsageRecords.providerKey,
      model: aiUsageRecords.model,
      requests: sql<number>`count(*)::int`,
      failures: sql<number>`count(*) filter (where ${aiUsageRecords.status} <> 'success')::int`,
      inputTokens: sql<number>`coalesce(sum(${aiUsageRecords.inputTokens}),0)::int`,
      outputTokens: sql<number>`coalesce(sum(${aiUsageRecords.outputTokens}),0)::int`,
      images: sql<number>`coalesce(sum(${aiUsageRecords.images}),0)::int`,
      costUsd: sql<number | null>`sum(${aiUsageRecords.costUsd})::float8`,
      unpriced: sql<number>`count(*) filter (where ${aiUsageRecords.costUsd} is null and ${aiUsageRecords.status} = 'success')::int`,
    })
    .from(aiUsageRecords)
    .where(and(eq(aiUsageRecords.organizationId, organizationId), gte(aiUsageRecords.createdAt, monthStart())))
    .groupBy(aiUsageRecords.providerKey, aiUsageRecords.model);
}
