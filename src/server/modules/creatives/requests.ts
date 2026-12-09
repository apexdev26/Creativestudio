import "server-only";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import {
  AI_PROVIDERS,
  aiGenerationJobs,
  companies,
  companyBrandGuidelines,
  creativePrompts,
  creativeRequestCompanies,
  creativeRequests,
  creativeVariations,
  metaAdAccounts,
  metaConnections,
  type CreativeOptions,
  type CreativeSize,
} from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere, authorizeCompany, companiesWithPermission } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import { insertJob } from "@/server/modules/ai/queue";
import { resolveProvider } from "@/server/modules/ai/runtime";
import { CREATIVE_STYLES, CREATIVE_TYPES, CREATIVE_TYPE_INFO, CUSTOM_SIZE_LIMITS, MAX_IMAGE_CALLS_PER_REQUEST, SIZE_PRESETS } from "@/lib/creative-options";
import { getMedia } from "@/server/modules/media/service";
import { baseSizeFor } from "./imaging";
import { emitAutomationEvent } from "@/server/modules/automation/events";
import { requestStatus, versionAssets } from "./shared";

// ── Validation ───────────────────────────────────────────────────────────────

const sizeSchema = z.union([
  z.enum(SIZE_PRESETS.map((s) => s.key) as [string, ...string[]]).transform((k): CreativeSize => {
    const p = SIZE_PRESETS.find((s) => s.key === k)!;
    return { key: p.key, width: p.width, height: p.height, label: p.label };
  }),
  z
    .object({ width: z.coerce.number().int().min(CUSTOM_SIZE_LIMITS.min).max(CUSTOM_SIZE_LIMITS.max), height: z.coerce.number().int().min(CUSTOM_SIZE_LIMITS.min).max(CUSTOM_SIZE_LIMITS.max) })
    .refine((s) => s.width / s.height >= CUSTOM_SIZE_LIMITS.minRatio && s.width / s.height <= CUSTOM_SIZE_LIMITS.maxRatio, "Aspect ratio must be between 1:3 and 3:1")
    .transform((s): CreativeSize => ({ key: `${s.width}x${s.height}`, width: s.width, height: s.height, label: "Custom" })),
]);

export const creativeRequestSchema = z
  .object({
    title: z.string().trim().max(120).optional(),
    prompt: z.string().trim().min(10, "Describe the creatives you want (at least 10 characters)").max(4000),
    companyIds: z.array(z.uuid()).min(1, "Select at least one company").max(50).transform((ids) => [...new Set(ids)]),
    creativeType: z.enum(CREATIVE_TYPES),
    styles: z.array(z.enum(CREATIVE_STYLES)).max(5).default([]),
    customStyle: z.string().trim().max(500).optional(),
    sizes: z.array(sizeSchema).max(6).default([]),
    variations: z.coerce.number().int().min(1).max(10).default(3),
    cards: z.coerce.number().int().min(2).max(10).optional(),
    objective: z.string().trim().max(60).optional(),
    destinationUrl: z.url({ protocol: /^https?$/ }).max(2000).optional(),
    quality: z.enum(["low", "medium", "high"]).default("medium"),
    useBrandGuidelines: z.boolean().default(true),
    overlayLogo: z.boolean().default(false),
    textInImage: z.enum(["none", "headline", "poster", "infoad"]).default("none"),
    extraLine: z.string().trim().max(200).optional(),
    autoCompliance: z.boolean().default(false),
    submitForApproval: z.boolean().default(false),
    sourceMediaId: z.uuid().optional(),
    sourceVariationId: z.uuid().optional(),
    textProviderKey: z.enum(AI_PROVIDERS).optional(),
    textModel: z.string().max(120).optional(),
    imageProviderKey: z.enum(AI_PROVIDERS).optional(),
    imageModel: z.string().max(120).optional(),
  })
  .superRefine((d, c) => {
    const info = CREATIVE_TYPE_INFO[d.creativeType];
    if (!info.available) c.addIssue({ code: "custom", path: ["creativeType"], message: info.unavailableReason ?? "Not available" });
    if (info.image && d.sizes.length === 0) c.addIssue({ code: "custom", path: ["sizes"], message: "Choose at least one size" });
    if (new Set(d.sizes.map((s) => s.key)).size !== d.sizes.length) c.addIssue({ code: "custom", path: ["sizes"], message: "Sizes must be unique" });
    if (info.source === "media" && !d.sourceMediaId) c.addIssue({ code: "custom", path: ["sourceMediaId"], message: "Choose an image from the media library to redesign" });
    if (info.source === "variation" && !d.sourceVariationId) c.addIssue({ code: "custom", path: ["sourceVariationId"], message: "Choose the creative to create variations of" });
  });

export type CreativeRequestInput = z.infer<typeof creativeRequestSchema>;

function optionsFrom(d: CreativeRequestInput): CreativeOptions {
  const info = CREATIVE_TYPE_INFO[d.creativeType];
  return {
    creativeType: d.creativeType,
    styles: d.styles,
    customStyle: d.customStyle || undefined,
    sizes: info.image ? d.sizes : [],
    variations: d.variations,
    cards: d.creativeType === "carousel" ? (d.cards ?? 3) : undefined,
    objective: d.objective || undefined,
    destinationUrl: d.destinationUrl,
    quality: d.quality,
    useBrandGuidelines: d.useBrandGuidelines,
    overlayLogo: info.image && d.overlayLogo,
    textInImage: d.textInImage,
    extraLine: d.textInImage === "infoad" && d.extraLine ? d.extraLine : undefined,
    autoCompliance: d.autoCompliance,
    submitForApproval: d.submitForApproval,
    sourceMediaId: info.source === "media" ? d.sourceMediaId : undefined,
    sourceVariationId: info.source === "variation" ? d.sourceVariationId : undefined,
  };
}

/** How many provider calls a request implies (used for the cost guard and the pre-generation estimate). */
export function planCalls(d: Pick<CreativeOptions, "creativeType" | "sizes" | "variations" | "cards" | "autoCompliance">, companyCount: number) {
  const info = CREATIVE_TYPE_INFO[d.creativeType];
  const variations = companyCount * d.variations;
  let sizes = d.sizes;
  if (d.creativeType === "carousel") {
    sizes = sizes.filter((s) => s.width / s.height >= 0.79 && s.width / s.height <= 1.01);
    if (!sizes.length) sizes = [{ key: "1080x1080", width: 1080, height: 1080 }];
  }
  const bases = new Set(sizes.map((s) => baseSizeFor(s.width, s.height))).size;
  const imagesPerVariation = info.image ? (d.creativeType === "carousel" ? (d.cards ?? 3) : 1) * bases : 0;
  const filesPerVariation = info.image ? (d.creativeType === "carousel" ? (d.cards ?? 3) : 1) * sizes.length : 0;
  return {
    companies: companyCount,
    variations,
    textCalls: companyCount,
    imageCalls: variations * imagesPerVariation,
    files: variations * filesPerVariation,
    complianceCalls: d.autoCompliance ? variations : 0,
  };
}

/** Validate everything a request needs (access, providers, sources, caps) without creating it. */
async function prepare(ctx: AuthContext, raw: unknown) {
  const d = creativeRequestSchema.parse(raw);
  const options = optionsFrom(d);
  const info = CREATIVE_TYPE_INFO[d.creativeType];
  const comps = [];
  for (const id of d.companyIds) {
    const c = await authorizeCompany(ctx, "creatives.generate", id);
    if (c.status !== "active") throw badRequest(`${c.name} is inactive. Reactivate it before generating creatives.`);
    if (d.submitForApproval) await authorizeCompany(ctx, "creatives.assign", id);
    comps.push(c);
  }
  const plan = planCalls(options, comps.length);
  if (plan.imageCalls > MAX_IMAGE_CALLS_PER_REQUEST) {
    throw badRequest(`This request would generate ${plan.imageCalls} images (limit ${MAX_IMAGE_CALLS_PER_REQUEST} per request). Reduce companies, variations, cards or sizes with different shapes.`);
  }
  const text = await resolveProvider(ctx.organizationId, "text", { providerKey: d.textProviderKey, model: d.textModel });
  const image = info.image ? await resolveProvider(ctx.organizationId, "image", { providerKey: d.imageProviderKey, model: d.imageModel }) : null;
  const analysis = d.autoCompliance ? await resolveProvider(ctx.organizationId, "analysis", {}) : null;
  if ((info.source === "media" || info.source === "variation") && image && image.providerKey === "anthropic") {
    throw badRequest("Redesigns need an image provider that can edit images (OpenAI or Gemini).");
  }
  if (options.sourceMediaId) {
    const m = await getMedia(ctx, options.sourceMediaId);
    if (m.kind !== "image") throw badRequest("The redesign source must be an image.");
  }
  if (options.sourceVariationId) {
    const db = await getDb();
    const [src] = await db.select().from(creativeVariations).where(and(eq(creativeVariations.id, options.sourceVariationId), eq(creativeVariations.organizationId, ctx.organizationId), isNull(creativeVariations.deletedAt)));
    if (!src) throw notFound("Source creative");
    await authorizeCompany(ctx, "creatives.view", src.companyId);
  }
  const imagePrice = image?.pricing?.imagePrice ?? null;
  return {
    d,
    options,
    comps,
    plan,
    providers: { text: { provider: text.providerKey, model: text.model }, image: image ? { provider: image.providerKey, model: image.model } : null, analysis: analysis ? { provider: analysis.providerKey, model: analysis.model } : null },
    estimate: {
      imageCostUsd: plan.imageCalls && imagePrice !== null ? Math.round(plan.imageCalls * imagePrice * 100) / 100 : plan.imageCalls ? null : 0,
      note: "Text and compliance costs depend on output length; see AI Integrations → Usage after the run. Provider invoices are authoritative.",
    },
  };
}

export async function estimateCreativeRequest(ctx: AuthContext, raw: unknown) {
  const p = await prepare(ctx, raw);
  return { plan: p.plan, providers: p.providers, estimate: p.estimate };
}

export async function createCreativeRequest(ctx: AuthContext, raw: unknown) {
  const p = await prepare(ctx, raw);
  const db = await getDb();
  const title = p.d.title || p.d.prompt.replace(/\s+/g, " ").slice(0, 60);
  const request = await db.transaction(async (tx) => {
    const [req] = await tx
      .insert(creativeRequests)
      .values({
        organizationId: ctx.organizationId,
        title,
        prompt: p.d.prompt,
        options: p.options,
        textProviderKey: p.providers.text.provider,
        textModel: p.providers.text.model,
        imageProviderKey: p.providers.image?.provider ?? null,
        imageModel: p.providers.image?.model ?? null,
        createdBy: ctx.userId,
      })
      .returning();
    for (const c of p.comps) {
      const [rc] = await tx.insert(creativeRequestCompanies).values({ organizationId: ctx.organizationId, requestId: req!.id, companyId: c.id, status: "queued" }).returning();
      const job = await insertJob(
        { organizationId: ctx.organizationId, companyId: c.id, createdBy: ctx.userId, jobType: "creative.company", input: { companyId: c.id, requestCompanyId: rc!.id }, providerKey: p.providers.text.provider, model: p.providers.text.model },
        tx,
      );
      await tx.update(creativeRequestCompanies).set({ jobId: job.id }).where(eq(creativeRequestCompanies.id, rc!.id));
    }
    return req!;
  });
  await recordAudit(ctx, {
    action: "creative.request_create",
    entityType: "creative_request",
    entityId: request.id,
    newValue: { title, creativeType: p.options.creativeType, companies: p.comps.map((c) => c.id), plan: p.plan },
  });
  for (const c of p.comps) await emitAutomationEvent(ctx.organizationId, "creative_request.created", { companyId: c.id, requestId: request.id, actorId: ctx.userId });
  return { id: request.id, plan: p.plan };
}

// ── Queries ──────────────────────────────────────────────────────────────────

async function scopeIds(ctx: AuthContext) {
  return companiesWithPermission(ctx, "creatives.view");
}

export const requestListQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(25) });

/** Requests that touch at least one company the user can view (progress counted over those companies only). */
export async function listCreativeRequests(ctx: AuthContext, raw: unknown = {}) {
  const q = requestListQuery.parse(raw ?? {});
  await authorizeAnywhere(ctx, "creatives.view");
  const scope = await scopeIds(ctx);
  if (scope !== "all" && !scope.length) return [];
  const db = await getDb();
  const visible = scope === "all" ? sql`true` : sql`rc.company_id in (${sql.join(scope.map((s) => sql`${s}`), sql`, `)})`;
  const reqs = await db
    .select()
    .from(creativeRequests)
    .where(and(eq(creativeRequests.organizationId, ctx.organizationId), sql`exists (select 1 from creative_request_companies rc where rc.request_id = ${creativeRequests.id} and ${visible})`))
    .orderBy(desc(creativeRequests.createdAt))
    .limit(q.limit);
  return Promise.all(
    reqs.map(async (r) => {
      const s = await requestStatus(db, r, scope === "all" ? undefined : scope);
      return { id: r.id, title: r.title, prompt: r.prompt, creativeType: r.options.creativeType, createdAt: r.createdAt, createdBy: r.createdBy, status: s.status, counts: s.counts };
    }),
  );
}

export async function getCreativeRequest(ctx: AuthContext, id: string) {
  await authorizeAnywhere(ctx, "creatives.view");
  const scope = await scopeIds(ctx);
  const db = await getDb();
  const [req] = await db.select().from(creativeRequests).where(and(eq(creativeRequests.id, id), eq(creativeRequests.organizationId, ctx.organizationId)));
  if (!req) throw notFound("Creative request");
  const rcConds = [eq(creativeRequestCompanies.requestId, id)];
  if (scope !== "all") rcConds.push(scope.length ? inArray(creativeRequestCompanies.companyId, scope) : sql`false`);
  const rcs = await db
    .select({ rc: creativeRequestCompanies, companyName: companies.name, logoKey: companies.logoKey })
    .from(creativeRequestCompanies)
    .innerJoin(companies, eq(companies.id, creativeRequestCompanies.companyId))
    .where(and(...rcConds))
    .orderBy(companies.name);
  if (!rcs.length) throw notFound("Creative request");
  const companyIds = rcs.map((r) => r.rc.companyId);
  const vars = await db
    .select()
    .from(creativeVariations)
    .where(and(eq(creativeVariations.requestId, id), inArray(creativeVariations.companyId, companyIds), isNull(creativeVariations.deletedAt)))
    .orderBy(creativeVariations.companyId, creativeVariations.variationNo);
  const withAssets = await Promise.all(vars.map(async (v) => ({ ...v, assets: await versionAssets(db, v.id, v.currentVersionNo) })));
  const s = await requestStatus(db, req, scope === "all" ? undefined : companyIds);
  return {
    id: req.id,
    title: req.title,
    prompt: req.prompt,
    options: req.options,
    providers: { text: { provider: req.textProviderKey, model: req.textModel }, image: req.imageProviderKey ? { provider: req.imageProviderKey, model: req.imageModel } : null },
    state: req.state,
    status: s.status,
    counts: s.counts,
    createdAt: req.createdAt,
    createdBy: req.createdBy,
    companies: rcs.map((r) => ({
      id: r.rc.id,
      companyId: r.rc.companyId,
      companyName: r.companyName,
      hasLogo: Boolean(r.logoKey),
      status: r.rc.status,
      error: r.rc.error,
      adaptedPrompt: r.rc.adaptedPrompt,
      variations: withAssets.filter((v) => v.companyId === r.rc.companyId),
    })),
  };
}

async function loadOwnRequest(ctx: AuthContext, id: string) {
  const db = await getDb();
  const [req] = await db.select().from(creativeRequests).where(and(eq(creativeRequests.id, id), eq(creativeRequests.organizationId, ctx.organizationId)));
  if (!req) throw notFound("Creative request");
  const rcs = await db.select().from(creativeRequestCompanies).where(eq(creativeRequestCompanies.requestId, id));
  // Must hold creatives.generate in every company of the request to control it.
  for (const rc of rcs) await authorizeCompany(ctx, "creatives.generate", rc.companyId);
  return { req, rcs, db };
}

/** Cancel everything still queued. Jobs already running finish their current step. */
export async function cancelCreativeRequest(ctx: AuthContext, id: string) {
  const { req, rcs, db } = await loadOwnRequest(ctx, id);
  if (req.state === "cancelled") throw conflict("The request is already cancelled.");
  const s = await requestStatus(db, req);
  if (!["queued", "processing"].includes(s.status)) throw conflict(`The request is already ${s.status}.`);
  await db.transaction(async (tx) => {
    await tx.update(creativeRequests).set({ state: "cancelled" }).where(eq(creativeRequests.id, id));
    const vars = await tx.select({ id: creativeVariations.id, imageJobId: creativeVariations.imageJobId }).from(creativeVariations).where(eq(creativeVariations.requestId, id));
    const jobIds = [...rcs.map((r) => r.jobId), ...vars.map((v) => v.imageJobId)].filter((x): x is string => Boolean(x));
    if (jobIds.length) await tx.update(aiGenerationJobs).set({ status: "cancelled", finishedAt: new Date() }).where(and(inArray(aiGenerationJobs.id, jobIds), inArray(aiGenerationJobs.status, ["queued", "pending"])));
    await tx.update(creativeRequestCompanies).set({ status: "cancelled" }).where(and(eq(creativeRequestCompanies.requestId, id), inArray(creativeRequestCompanies.status, ["queued", "pending"])));
    await tx.update(creativeVariations).set({ generationStatus: "cancelled" }).where(and(eq(creativeVariations.requestId, id), inArray(creativeVariations.generationStatus, ["queued", "pending"])));
  });
  await recordAudit(ctx, { action: "creative.request_cancel", entityType: "creative_request", entityId: id });
  return { ok: true };
}

/** Re-queue every failed/cancelled company step and image of a request. */
export async function retryCreativeRequest(ctx: AuthContext, id: string) {
  const { req, rcs, db } = await loadOwnRequest(ctx, id);
  let n = 0;
  await db.transaction(async (tx) => {
    await tx.update(creativeRequests).set({ state: "active", notifiedAt: null }).where(eq(creativeRequests.id, id));
    for (const rc of rcs.filter((r) => r.status === "failed" || r.status === "cancelled")) {
      const job = await insertJob({ organizationId: req.organizationId, companyId: rc.companyId, createdBy: ctx.userId, jobType: "creative.company", input: { companyId: rc.companyId, requestCompanyId: rc.id }, providerKey: req.textProviderKey, model: req.textModel }, tx);
      await tx.update(creativeRequestCompanies).set({ status: "queued", error: null, jobId: job.id }).where(eq(creativeRequestCompanies.id, rc.id));
      n++;
    }
    const vars = await tx.select().from(creativeVariations).where(and(eq(creativeVariations.requestId, id), isNull(creativeVariations.deletedAt), inArray(creativeVariations.generationStatus, ["failed", "cancelled"])));
    for (const v of vars) {
      const job = await insertJob({ organizationId: req.organizationId, companyId: v.companyId, createdBy: ctx.userId, jobType: "creative.image", input: { companyId: v.companyId, variationId: v.id }, providerKey: req.imageProviderKey, model: req.imageModel }, tx);
      await tx.update(creativeVariations).set({ generationStatus: "queued", generationError: null, imageJobId: job.id }).where(eq(creativeVariations.id, v.id));
      n++;
    }
  });
  if (!n) throw conflict("Nothing to retry: no failed or cancelled steps.");
  await recordAudit(ctx, { action: "creative.request_retry", entityType: "creative_request", entityId: id, newValue: { requeued: n } });
  return { requeued: n };
}

// ── Studio company grid ──────────────────────────────────────────────────────

export async function listStudioCompanies(ctx: AuthContext) {
  await authorizeAnywhere(ctx, "creatives.generate");
  const scope = await companiesWithPermission(ctx, "creatives.generate");
  if (scope !== "all" && !scope.length) return [];
  const db = await getDb();
  const conds = [eq(companies.organizationId, ctx.organizationId), isNull(companies.deletedAt), eq(companies.status, "active")];
  if (scope !== "all") conds.push(inArray(companies.id, scope));
  const rows = await db
    .select({ c: companies, b: companyBrandGuidelines })
    .from(companies)
    .leftJoin(companyBrandGuidelines, eq(companyBrandGuidelines.companyId, companies.id))
    .where(and(...conds))
    .orderBy(companies.name);
  const ids = rows.map((r) => r.c.id);
  const accounts = ids.length
    ? await db
        .select({ companyId: metaAdAccounts.companyId, n: count(), expired: sql<number>`count(*) filter (where ${metaConnections.status} <> 'active')::int` })
        .from(metaAdAccounts)
        .innerJoin(metaConnections, eq(metaConnections.id, metaAdAccounts.connectionId))
        .where(inArray(metaAdAccounts.companyId, ids))
        .groupBy(metaAdAccounts.companyId)
    : [];
  return rows.map(({ c, b }) => {
    const missing = [
      !c.logoKey && "logo",
      !b?.primaryColor && "brand colors",
      !b?.toneOfVoice && !b?.guidelines && "tone / guidelines",
      !c.website && "website",
      !c.description && !c.targetAudience && "description / audience",
    ].filter(Boolean) as string[];
    const a = accounts.find((x) => x.companyId === c.id);
    return {
      id: c.id,
      name: c.name,
      website: c.website,
      industry: c.industry,
      hasLogo: Boolean(c.logoKey),
      brandStatus: missing.length === 0 ? ("complete" as const) : missing.length <= 2 ? ("partial" as const) : ("missing" as const),
      brandMissing: missing,
      brand: {
        primaryColor: b?.primaryColor ?? null,
        secondaryColor: b?.secondaryColor ?? null,
        accentColor: b?.accentColor ?? null,
        toneOfVoice: b?.toneOfVoice ?? null,
        disclaimers: b?.disclaimers ?? null,
        complianceRules: b?.complianceRules ?? null,
        doNotUse: b?.doNotUse ?? null,
      },
      phone: c.primaryContactPhone,
      serviceArea: c.serviceArea,
      targetAudience: c.targetAudience,
      meta: a ? { adAccounts: Number(a.n), status: a.expired ? ("attention" as const) : ("connected" as const) } : { adAccounts: 0, status: "none" as const },
    };
  });
}

// ── Saved prompts ────────────────────────────────────────────────────────────

export const promptSchema = z.object({ title: z.string().trim().min(2).max(120), prompt: z.string().trim().min(10).max(4000) });

export async function listPrompts(ctx: AuthContext) {
  await authorizeAnywhere(ctx, "creatives.generate");
  const db = await getDb();
  return db.select().from(creativePrompts).where(eq(creativePrompts.organizationId, ctx.organizationId)).orderBy(desc(creativePrompts.createdAt)).limit(100);
}

export async function createPrompt(ctx: AuthContext, raw: unknown) {
  const data = promptSchema.parse(raw);
  await authorizeAnywhere(ctx, "creatives.generate");
  const db = await getDb();
  const [row] = await db.insert(creativePrompts).values({ ...data, organizationId: ctx.organizationId, createdBy: ctx.userId }).returning();
  await recordAudit(ctx, { action: "creative.prompt_create", entityType: "creative_prompt", entityId: row!.id, newValue: { title: data.title } });
  return row!;
}

/** The author, or anyone holding creatives.generate org-wide, can delete a saved prompt. */
export async function deletePrompt(ctx: AuthContext, id: string) {
  const access = await authorizeAnywhere(ctx, "creatives.generate");
  const db = await getDb();
  const [existing] = await db.select().from(creativePrompts).where(and(eq(creativePrompts.id, id), eq(creativePrompts.organizationId, ctx.organizationId)));
  if (!existing) throw notFound("Prompt");
  if (existing.createdBy !== ctx.userId && !access.orgPermissions.has("creatives.generate")) throw forbidden();
  const [row] = await db.delete(creativePrompts).where(eq(creativePrompts.id, id)).returning();
  if (!row) throw notFound("Prompt");
  await recordAudit(ctx, { action: "creative.prompt_delete", entityType: "creative_prompt", entityId: id, previousValue: { title: row.title } });
}
