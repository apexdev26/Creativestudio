import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { aiGenerationJobs, users, type AiJobStatus } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere, authorizeCompany, can, companiesWithPermission, getAccess } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { notify } from "@/server/modules/notifications/service";
import { AppError, conflict, notFound } from "@/server/http/errors";
import { reportError } from "@/server/observability";
import { storage } from "@/server/modules/storage";
import { adCopySchema, generateAdCopy, imageJobSchema } from "./tasks";
import { runAi } from "./runtime";
import { CREATIVE_JOB_HANDLERS } from "@/server/modules/creatives/generation";
import { EMAIL_JOB_HANDLERS } from "@/server/modules/email/service";
import { META_JOB_HANDLERS } from "@/server/modules/meta/sync";
import { AUTOMATION_JOB_HANDLERS } from "@/server/modules/automation/engine";

/**
 * Durable job queue on PostgreSQL. Workers claim one job at a time with FOR UPDATE SKIP LOCKED,
 * so several worker processes can run safely. Statuses: queued → processing → completed | failed
 * (retryable errors go back to queued with exponential backoff); queued jobs can be cancelled.
 */

const STALE_LOCK_MS = 15 * 60_000;

type Job = typeof aiGenerationJobs.$inferSelect;
type Handler = (ctx: AuthContext, job: Job) => Promise<Record<string, unknown>>;

interface JobHandler {
  label: string;
  /** Public handlers can be enqueued through POST /api/ai/jobs; internal ones only by their pipeline. */
  schema?: z.ZodType<{ companyId: string }>;
  run?: Handler;
  /** System jobs (e.g. email delivery) run without a user context. */
  runSystem?: (job: Job) => Promise<Record<string, unknown>>;
  /** Called when the job fails for good (no more retries). */
  onFinalFailure?: (job: Job, message: string) => Promise<void>;
  onCancel?: (job: Job) => Promise<void>;
  onRetry?: (job: Job) => Promise<void>;
  /** Per-job completion/failure notifications (pipelines notify once per request instead). */
  notify?: boolean;
}

const HANDLERS: Record<string, JobHandler> = {
  ...CREATIVE_JOB_HANDLERS,
  ...EMAIL_JOB_HANDLERS,
  ...META_JOB_HANDLERS,
  ...AUTOMATION_JOB_HANDLERS,
  "ai.ad_copy": {
    label: "Ad copy",
    schema: adCopySchema,
    run: async (ctx, job) => generateAdCopy(ctx, job.input, job.id) as unknown as Record<string, unknown>,
  },
  "ai.image": {
    label: "Image",
    schema: imageJobSchema,
    run: async (ctx, job) => {
      const input = imageJobSchema.parse(job.input);
      await authorizeCompany(ctx, "creatives.generate", input.companyId);
      const res = await runAi(
        ctx.organizationId,
        "image",
        "image_generation",
        { providerKey: input.providerKey, model: input.model, companyId: input.companyId, userId: ctx.userId, jobId: job.id },
        async (adapter, model) => {
          if (!adapter.generateImage) throw new AppError("bad_request", "This provider does not support image generation.");
          return adapter.generateImage({ model, prompt: input.prompt, size: input.size, count: input.count });
        },
        (r) => r.images.length,
      );
      const images = [];
      for (const [i, img] of res.images.entries()) {
        const ext = img.mediaType.includes("jpeg") ? "jpg" : img.mediaType.includes("webp") ? "webp" : "png";
        const key = `org/${ctx.organizationId}/ai/${job.id}/${i}.${ext}`;
        await storage().put(key, Buffer.from(img.base64, "base64"), img.mediaType);
        images.push({ index: i, key, mediaType: img.mediaType });
      }
      return { images, provider: res.providerKey, model: res.model, costUsd: res.costUsd };
    },
  },
};
export const JOB_TYPES = Object.keys(HANDLERS).filter((k) => HANDLERS[k]!.schema) as [string, ...string[]];
export const jobTypeLabel = (t: string) => HANDLERS[t]?.label ?? t;

export const enqueueSchema = z.object({
  jobType: z.enum(JOB_TYPES),
  input: z.record(z.string(), z.unknown()),
  idempotencyKey: z.string().max(120).optional(),
});

function toJobDTO(j: Job) {
  const { lockedBy: _l, ...rest } = j;
  return rest;
}

/** Idempotency keys are scoped to the user and company, so one user's key can't return another's job. */
const idemKey = (ctx: AuthContext, companyId: string, key: string) => `${ctx.organizationId}:${ctx.userId}:${companyId}:${key}`;

export async function enqueueJob(ctx: AuthContext, raw: unknown) {
  const data = enqueueSchema.parse(raw);
  const handler = HANDLERS[data.jobType]!;
  const input = handler.schema!.parse(data.input);
  await authorizeCompany(ctx, "creatives.generate", input.companyId);
  const db = await getDb();
  if (data.idempotencyKey) {
    const [dupe] = await db.select().from(aiGenerationJobs).where(and(eq(aiGenerationJobs.idempotencyKey, idemKey(ctx, input.companyId, data.idempotencyKey)), eq(aiGenerationJobs.organizationId, ctx.organizationId)));
    if (dupe) return toJobDTO(dupe);
  }
  const p = input as { providerKey?: string; model?: string };
  const [job] = await db
    .insert(aiGenerationJobs)
    .values({
      organizationId: ctx.organizationId,
      companyId: input.companyId,
      createdBy: ctx.userId,
      jobType: data.jobType,
      providerKey: (p.providerKey as Job["providerKey"]) ?? null,
      model: p.model ?? null,
      status: "queued",
      input: input as Record<string, unknown>,
      idempotencyKey: data.idempotencyKey ? idemKey(ctx, input.companyId, data.idempotencyKey) : null,
    })
    .returning();
  await recordAudit(ctx, { action: "ai.job_enqueue", entityType: "ai_job", entityId: job!.id, companyId: input.companyId, newValue: { jobType: data.jobType } });
  return toJobDTO(job!);
}

export const jobListQuery = z.object({
  status: z.enum(["pending", "queued", "processing", "completed", "failed", "cancelled"]).optional(),
  companyId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
});

export async function listJobs(ctx: AuthContext, raw: unknown = {}) {
  const q = jobListQuery.parse(raw ?? {});
  await authorizeAnywhere(ctx, "creatives.generate");
  const scope = await companiesWithPermission(ctx, "creatives.generate");
  const db = await getDb();
  const conds: SQL[] = [eq(aiGenerationJobs.organizationId, ctx.organizationId), sql`${aiGenerationJobs.jobType} not like 'email.%' and ${aiGenerationJobs.jobType} not like 'meta.%' and ${aiGenerationJobs.jobType} not like 'automation.%'`];
  if (scope !== "all") {
    if (!scope.length) return [];
    conds.push(inArray(aiGenerationJobs.companyId, scope));
  }
  if (q.status) conds.push(eq(aiGenerationJobs.status, q.status));
  if (q.companyId) conds.push(eq(aiGenerationJobs.companyId, q.companyId));
  const rows = await db.select().from(aiGenerationJobs).where(and(...conds)).orderBy(desc(aiGenerationJobs.createdAt)).limit(q.limit);
  return rows.map(toJobDTO);
}

async function loadJob(ctx: AuthContext, id: string) {
  const db = await getDb();
  const [job] = await db.select().from(aiGenerationJobs).where(and(eq(aiGenerationJobs.id, id), eq(aiGenerationJobs.organizationId, ctx.organizationId)));
  const access = await getAccess(ctx);
  if (!job || HANDLERS[job.jobType]?.runSystem || (job.companyId && !access.accessAll && !access.memberCompanyIds.has(job.companyId))) throw notFound("Job");
  // Visible to the creator, or to anyone who can view/generate creatives in that company.
  if (job.createdBy !== ctx.userId && !(can(access, "creatives.view", job.companyId ?? undefined) || can(access, "creatives.generate", job.companyId ?? undefined))) throw notFound("Job");
  return job;
}

export async function getJob(ctx: AuthContext, id: string) {
  return toJobDTO(await loadJob(ctx, id));
}

export async function cancelJob(ctx: AuthContext, id: string) {
  const job = await loadJob(ctx, id);
  if (job.companyId) await authorizeCompany(ctx, "creatives.generate", job.companyId);
  const db = await getDb();
  const [row] = await db
    .update(aiGenerationJobs)
    .set({ status: "cancelled", finishedAt: new Date() })
    .where(and(eq(aiGenerationJobs.id, id), inArray(aiGenerationJobs.status, ["pending", "queued"])))
    .returning();
  if (!row) throw conflict(job.status === "processing" ? "The job is already running and can't be cancelled." : `The job is already ${job.status}.`);
  await HANDLERS[job.jobType]?.onCancel?.(row);
  await recordAudit(ctx, { action: "ai.job_cancel", entityType: "ai_job", entityId: id, companyId: job.companyId });
  return toJobDTO(row);
}

export async function retryJob(ctx: AuthContext, id: string) {
  const job = await loadJob(ctx, id);
  if (job.companyId) await authorizeCompany(ctx, "creatives.generate", job.companyId);
  const db = await getDb();
  const [row] = await db
    .update(aiGenerationJobs)
    .set({ status: "queued", attempts: 0, error: null, runAfter: new Date(), finishedAt: null, lockedAt: null, lockedBy: null })
    .where(and(eq(aiGenerationJobs.id, id), inArray(aiGenerationJobs.status, ["failed", "cancelled"])))
    .returning();
  if (!row) throw conflict(`Only failed or cancelled jobs can be retried (this job is ${job.status}).`);
  await HANDLERS[job.jobType]?.onRetry?.(row);
  await recordAudit(ctx, { action: "ai.job_retry", entityType: "ai_job", entityId: id, companyId: job.companyId });
  return toJobDTO(row);
}

/** Stream a generated image only to users who can see the job's company. */
export async function getJobImage(ctx: AuthContext, id: string, index: number) {
  const job = await loadJob(ctx, id);
  const images = (job.output?.images ?? []) as { index: number; key: string; mediaType: string }[];
  const img = images.find((i) => i.index === index);
  if (!img) throw notFound("Image");
  const data = await storage().get(img.key);
  if (!data) throw notFound("Image");
  return { data, mediaType: img.mediaType };
}

// ── Worker side ──────────────────────────────────────────────────────────────

function rowsOf(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res as Record<string, unknown>[];
  return ((res as { rows?: Record<string, unknown>[] }).rows ?? []) as Record<string, unknown>[];
}

/** Return jobs stuck in processing (crashed worker) to the queue. */
export async function recoverStaleJobs() {
  const db = await getDb();
  await db
    .update(aiGenerationJobs)
    .set({ status: "queued", lockedAt: null, lockedBy: null })
    .where(and(eq(aiGenerationJobs.status, "processing"), lt(aiGenerationJobs.lockedAt, new Date(Date.now() - STALE_LOCK_MS))));
}

export async function claimNextJob(workerId: string): Promise<Job | null> {
  const db = await getDb();
  const res = await db.execute(sql`
    update ai_generation_jobs
       set status = 'processing', locked_at = now(), locked_by = ${workerId}, attempts = attempts + 1,
           started_at = coalesce(started_at, now()), updated_at = now()
     where id = (
       select id from ai_generation_jobs
        where status = 'queued' and run_after <= now()
        order by run_after
        limit 1
        for update skip locked)
    returning id`);
  const id = rowsOf(res)[0]?.id as string | undefined;
  if (!id) return null;
  const [job] = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.id, id));
  return job ?? null;
}

const NON_RETRYABLE = new Set(["reauthorization_required", "bad_request", "validation_failed", "forbidden", "not_found", "integration_not_configured", "unauthenticated", "conflict"]);

function isRetryable(e: unknown) {
  if (e instanceof AppError) {
    if (NON_RETRYABLE.has(e.code)) return false;
    if ((e.details as { kind?: string } | undefined)?.kind === "refusal") return false;
    return true;
  }
  if (e instanceof z.ZodError) return false;
  return true;
}

/** Build the job owner's context; their *current* permissions are re-checked by the task. */
async function contextForJob(job: Job): Promise<AuthContext> {
  const db = await getDb();
  const [u] = job.createdBy ? await db.select().from(users).where(eq(users.id, job.createdBy)) : [];
  if (!u || u.status !== "active" || u.deletedAt) throw new AppError("forbidden", "The user who created this job is no longer active.");
  return { userId: u.id, organizationId: u.organizationId, email: u.email, name: u.name };
}

export async function processJob(job: Job) {
  const db = await getDb();
  const handler = HANDLERS[job.jobType];
  try {
    if (!handler) throw new AppError("bad_request", `Unknown job type ${job.jobType}`);
    const output = handler.runSystem ? await handler.runSystem(job) : await handler.run!(await contextForJob(job), job);
    await db.update(aiGenerationJobs).set({ status: "completed", output, error: null, finishedAt: new Date(), lockedAt: null, lockedBy: null }).where(eq(aiGenerationJobs.id, job.id));
    if (job.createdBy && handler.notify !== false) {
      await notify({ organizationId: job.organizationId, userId: job.createdBy, companyId: job.companyId, type: "ai.job_completed", title: `${jobTypeLabel(job.jobType)} generation completed`, link: "/ai-integrations?tab=jobs" });
    }
    return "completed" as AiJobStatus;
  } catch (e) {
    const message = e instanceof AppError || e instanceof Error ? e.message.slice(0, 1000) : "Job failed";
    const retry = isRetryable(e) && job.attempts < job.maxAttempts;
    // Expected failures (AppError: provider rejected, permission removed…) are user-facing; anything else is a bug.
    if (!(e instanceof AppError)) reportError(e, { source: "job", jobType: job.jobType, organizationId: job.organizationId, userId: job.createdBy ?? undefined, extra: { jobId: job.id, attempt: job.attempts, willRetry: retry } });
    const backoffMs = Math.min(30 * 60_000, 30_000 * 2 ** (job.attempts - 1));
    await db
      .update(aiGenerationJobs)
      .set(
        retry
          ? { status: "queued", error: message, runAfter: new Date(Date.now() + backoffMs), lockedAt: null, lockedBy: null }
          : { status: "failed", error: message, finishedAt: new Date(), lockedAt: null, lockedBy: null },
      )
      .where(eq(aiGenerationJobs.id, job.id));
    if (!retry) await handler?.onFinalFailure?.(job, message).catch((err) => console.error("[worker] onFinalFailure hook failed", err));
    if (!retry && job.createdBy && handler?.notify !== false) {
      await notify({ organizationId: job.organizationId, userId: job.createdBy, companyId: job.companyId, type: "ai.job_failed", title: `${jobTypeLabel(job.jobType)} generation failed`, body: message.slice(0, 300), link: "/ai-integrations?tab=jobs" });
    }
    return (retry ? "queued" : "failed") as AiJobStatus;
  }
}

/** Process up to `max` ready jobs sequentially. Returns how many were processed. */
export async function runWorkerOnce(workerId = `worker-${randomUUID().slice(0, 8)}`, max = 10) {
  await recoverStaleJobs();
  let n = 0;
  for (; n < max; n++) {
    const job = await claimNextJob(workerId);
    if (!job) break;
    await processJob(job);
  }
  return n;
}
