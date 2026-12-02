import "server-only";
import { and, asc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { AI_PROVIDERS, AI_TASKS, aiModels, aiProviderConfigs, type AiProviderKey } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorize, authorizeAnywhere } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { deleteSecret, getSecret, putSecret } from "@/server/security/vault";
import { AppError, badRequest, notFound } from "@/server/http/errors";
import { createAdapter, PROVIDER_INFO } from "./providers/registry";
import { AiProviderError } from "./providers/types";
import { ANTHROPIC_PRICES, ANTHROPIC_SUGGESTED_DEFAULT } from "./providers/anthropic";

export const providerKeySchema = z.enum(AI_PROVIDERS);

export const upsertProviderSchema = z.object({
  providerKey: providerKeySchema,
  /** Omit to keep the stored key. */
  apiKey: z.string().trim().min(10).max(500).optional(),
  isEnabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  defaultModels: z.object({ text: z.string().max(120).nullable().optional(), image: z.string().max(120).nullable().optional(), analysis: z.string().max(120).nullable().optional() }).optional(),
  limits: z
    .object({
      monthlyBudgetUsd: z.number().min(0).max(1_000_000).nullable(),
      requestsPerMinute: z.number().int().min(1).max(10_000).nullable(),
    })
    .optional(),
});

export const updateModelSchema = z.object({
  inputPricePerM: z.number().min(0).max(10_000).nullable().optional(),
  outputPricePerM: z.number().min(0).max(10_000).nullable().optional(),
  imagePrice: z.number().min(0).max(1_000).nullable().optional(),
  isEnabled: z.boolean().optional(),
});

type Config = typeof aiProviderConfigs.$inferSelect;

export function toProviderDTO(c: Config | undefined, provider: AiProviderKey) {
  return {
    providerKey: provider,
    ...PROVIDER_INFO[provider],
    configured: !!c,
    keyHint: c?.apiKeyLast4 ? `••••${c.apiKeyLast4}` : null,
    isEnabled: c?.isEnabled ?? false,
    isDefault: c?.isDefault ?? false,
    defaultModels: c?.defaultModels ?? {},
    limits: c?.limits ?? { monthlyBudgetUsd: null, requestsPerMinute: null },
    status: c?.status ?? "untested",
    lastTestedAt: c?.lastTestedAt ?? null,
    lastError: c?.lastError ?? null,
  };
}
export type ProviderDTO = ReturnType<typeof toProviderDTO>;

/** Provider list visible to anyone who can generate creatives (no secrets). */
export async function listProviders(ctx: AuthContext) {
  await authorizeAnywhere(ctx, "creatives.generate").catch(() => authorize(ctx, "integrations.manage"));
  const db = await getDb();
  const rows = await db.select().from(aiProviderConfigs).where(eq(aiProviderConfigs.organizationId, ctx.organizationId));
  return AI_PROVIDERS.map((p) => toProviderDTO(rows.find((r) => r.providerKey === p), p));
}

export async function listModels(ctx: AuthContext, provider?: AiProviderKey) {
  await authorizeAnywhere(ctx, "creatives.generate").catch(() => authorize(ctx, "integrations.manage"));
  const db = await getDb();
  const conds = [eq(aiModels.organizationId, ctx.organizationId)];
  if (provider) conds.push(eq(aiModels.providerKey, provider));
  return db.select().from(aiModels).where(and(...conds)).orderBy(asc(aiModels.providerKey), asc(aiModels.modelId));
}

export async function upsertProvider(ctx: AuthContext, raw: unknown) {
  await authorize(ctx, "integrations.manage");
  const data = upsertProviderSchema.parse(raw);
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(aiProviderConfigs)
    .where(and(eq(aiProviderConfigs.organizationId, ctx.organizationId), eq(aiProviderConfigs.providerKey, data.providerKey)));
  if (!existing && !data.apiKey) throw badRequest("An API key is required to add this provider.");

  const defaultModels = data.defaultModels
    ? Object.fromEntries(Object.entries({ ...(existing?.defaultModels ?? {}), ...data.defaultModels }).filter(([k, v]) => (AI_TASKS as readonly string[]).includes(k) && v))
    : (existing?.defaultModels ?? {});
  const patch = {
    ...(data.apiKey ? { apiKeyLast4: data.apiKey.slice(-4), status: "untested" as const, lastError: null } : {}),
    ...(data.isEnabled !== undefined ? { isEnabled: data.isEnabled } : {}),
    ...(data.isDefault !== undefined ? { isDefault: data.isDefault } : {}),
    ...(data.limits ? { limits: data.limits } : {}),
    defaultModels,
  };
  const row = await db.transaction(async (tx) => {
    if (data.isDefault) {
      await tx.update(aiProviderConfigs).set({ isDefault: false }).where(and(eq(aiProviderConfigs.organizationId, ctx.organizationId), ne(aiProviderConfigs.providerKey, data.providerKey)));
    }
    const storeKey = (id: string) =>
      data.apiKey ? putSecret({ organizationId: ctx.organizationId, ownerType: "ai_provider", ownerId: id, aadExtra: data.providerKey }, data.apiKey, tx) : Promise.resolve();
    if (existing) {
      const [r] = await tx.update(aiProviderConfigs).set(patch).where(eq(aiProviderConfigs.id, existing.id)).returning();
      await storeKey(existing.id);
      return r!;
    }
    const [r] = await tx
      .insert(aiProviderConfigs)
      .values({
        organizationId: ctx.organizationId,
        providerKey: data.providerKey,
        apiKeyLast4: patch.apiKeyLast4!,
        isEnabled: data.isEnabled ?? true,
        isDefault: data.isDefault ?? false,
        defaultModels: { ...(data.providerKey === "anthropic" ? { text: ANTHROPIC_SUGGESTED_DEFAULT, analysis: ANTHROPIC_SUGGESTED_DEFAULT } : {}), ...defaultModels },
        limits: data.limits ?? { monthlyBudgetUsd: null, requestsPerMinute: null },
        createdBy: ctx.userId,
      })
      .returning();
    await storeKey(r!.id);
    return r!;
  });
  await recordAudit(ctx, {
    action: existing ? "ai.provider_update" : "ai.provider_add",
    entityType: "ai_provider",
    entityId: row.id,
    newValue: { provider: data.providerKey, keyReplaced: !!data.apiKey, isEnabled: row.isEnabled, isDefault: row.isDefault, defaultModels: row.defaultModels, limits: row.limits },
  });
  return toProviderDTO(row, data.providerKey);
}

export async function removeProvider(ctx: AuthContext, provider: AiProviderKey) {
  await authorize(ctx, "integrations.manage");
  const db = await getDb();
  const rows = await db.transaction(async (tx) => {
    const r = await tx
      .delete(aiProviderConfigs)
      .where(and(eq(aiProviderConfigs.organizationId, ctx.organizationId), eq(aiProviderConfigs.providerKey, provider)))
      .returning({ id: aiProviderConfigs.id });
    if (r[0]) await deleteSecret({ organizationId: ctx.organizationId, ownerType: "ai_provider", ownerId: r[0].id }, tx);
    return r;
  });
  if (!rows.length) throw notFound("AI provider");
  await recordAudit(ctx, { action: "ai.provider_remove", entityType: "ai_provider", entityId: rows[0]!.id, previousValue: { provider } });
}

/** Load a usable adapter for a provider (server-side only; decrypts the key in memory). */
export async function loadProvider(organizationId: string, provider: AiProviderKey) {
  const db = await getDb();
  const [c] = await db.select().from(aiProviderConfigs).where(and(eq(aiProviderConfigs.organizationId, organizationId), eq(aiProviderConfigs.providerKey, provider)));
  const notConfigured = new AppError("integration_not_configured", `${PROVIDER_INFO[provider].name} is not connected. Add an API key in AI Integrations.`);
  if (!c) throw notConfigured;
  const key = await getSecret({ organizationId, ownerType: "ai_provider", ownerId: c.id, aadExtra: provider });
  if (!key) throw notConfigured;
  return { config: c, adapter: createAdapter(provider, key) };
}

/**
 * Test the key by listing models; stores discovered models (keeping admin-entered prices) and marks status.
 * Never echoes the key; provider error messages are sanitised by the adapters.
 */
export async function testProvider(ctx: AuthContext, provider: AiProviderKey) {
  await authorize(ctx, "integrations.manage");
  const { config, adapter } = await loadProvider(ctx.organizationId, provider);
  const db = await getDb();
  try {
    const models = await adapter.listModels();
    await db.transaction(async (tx) => {
      for (const m of models) {
        const price = provider === "anthropic" ? ANTHROPIC_PRICES[m.id] : undefined;
        await tx
          .insert(aiModels)
          .values({
            organizationId: ctx.organizationId,
            providerKey: provider,
            modelId: m.id,
            displayName: m.displayName,
            capabilities: m.capabilities,
            inputPricePerM: price?.[0] ?? null,
            outputPricePerM: price?.[1] ?? null,
          })
          .onConflictDoUpdate({
            target: [aiModels.organizationId, aiModels.providerKey, aiModels.modelId],
            set: { displayName: m.displayName, capabilities: m.capabilities, discoveredAt: new Date() },
          });
      }
      await tx.update(aiProviderConfigs).set({ status: "ok", lastError: null, lastTestedAt: new Date() }).where(eq(aiProviderConfigs.id, config.id));
    });
    await recordAudit(ctx, { action: "ai.provider_test", entityType: "ai_provider", entityId: config.id, newValue: { provider, models: models.length } });
    return { ok: true as const, models: models.length };
  } catch (e) {
    const message = e instanceof AiProviderError ? e.message : "Connection test failed";
    await db.update(aiProviderConfigs).set({ status: "error", lastError: message, lastTestedAt: new Date() }).where(eq(aiProviderConfigs.id, config.id));
    await recordAudit(ctx, { action: "ai.provider_test", entityType: "ai_provider", entityId: config.id, newValue: { provider, error: message }, status: "failure" });
    return { ok: false as const, error: message };
  }
}

export async function updateModel(ctx: AuthContext, id: string, raw: unknown) {
  await authorize(ctx, "integrations.manage");
  const data = updateModelSchema.parse(raw);
  const db = await getDb();
  const [row] = await db.update(aiModels).set(data).where(and(eq(aiModels.id, id), eq(aiModels.organizationId, ctx.organizationId))).returning();
  if (!row) throw notFound("Model");
  await recordAudit(ctx, { action: "ai.model_update", entityType: "ai_model", entityId: id, newValue: { model: row.modelId, ...data } });
  return row;
}

/** Add a model id manually (e.g. a new model not yet listed, or a model the key can use but listing omits). */
export async function addModel(ctx: AuthContext, raw: unknown) {
  await authorize(ctx, "integrations.manage");
  const data = z
    .object({ providerKey: providerKeySchema, modelId: z.string().trim().regex(/^[A-Za-z0-9._:/-]{2,120}$/), capabilities: z.array(z.enum(AI_TASKS)).min(1) })
    .parse(raw);
  const db = await getDb();
  const price = data.providerKey === "anthropic" ? ANTHROPIC_PRICES[data.modelId] : undefined;
  const [row] = await db
    .insert(aiModels)
    .values({ organizationId: ctx.organizationId, ...data, displayName: data.modelId, inputPricePerM: price?.[0] ?? null, outputPricePerM: price?.[1] ?? null })
    .onConflictDoUpdate({ target: [aiModels.organizationId, aiModels.providerKey, aiModels.modelId], set: { capabilities: data.capabilities, isEnabled: true } })
    .returning();
  await recordAudit(ctx, { action: "ai.model_add", entityType: "ai_model", entityId: row!.id, newValue: data });
  return row!;
}
