import "server-only";
import { z } from "zod";

const base64Key = (minBytes: number) =>
  z
    .string()
    .min(1, "is required")
    .refine((v) => {
      try {
        return Buffer.from(v, "base64").length >= minBytes;
      } catch {
        return false;
      }
    }, `must be base64 encoding at least ${minBytes} bytes (run: npm run gen:secrets)`);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url().default("http://localhost:3000"),
  DATABASE_URL: z.string().optional().transform((v) => (v ? v : undefined)),
  PGLITE_DIR: z.string().default("./.data/pglite"),
  SESSION_SECRET: base64Key(32),
  ENCRYPTION_KEY: base64Key(32),
  /** Only during key rotation: the old ENCRYPTION_KEY, used to decrypt values not yet re-encrypted. */
  ENCRYPTION_KEY_PREVIOUS: z
    .string()
    .optional()
    .transform((v) => v || undefined)
    .pipe(base64Key(32).optional()),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(168),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  LOCAL_STORAGE_DIR: z.string().default("./.data/uploads"),
  /** S3-compatible object storage (AWS S3, Cloudflare R2, MinIO, Supabase Storage S3 API…). */
  S3_BUCKET: z.string().optional().transform((v) => v || undefined),
  S3_REGION: z.string().optional().transform((v) => v || "us-east-1"),
  /** Custom endpoint for non-AWS providers, e.g. https://<account>.r2.cloudflarestorage.com */
  S3_ENDPOINT: z.url().optional().or(z.literal("").transform(() => undefined)),
  /** Optional: omit both to use the SDK's default credential chain (IAM role, env, profile). */
  S3_ACCESS_KEY_ID: z.string().optional().transform((v) => v || undefined),
  S3_SECRET_ACCESS_KEY: z.string().optional().transform((v) => v || undefined),
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false", ""])
    .optional()
    .transform((v) => v === "true"),
  S3_KEY_PREFIX: z.string().regex(/^[A-Za-z0-9._\/-]*$/).optional().default(""),
  /** Server-side encryption header for AWS S3 (leave empty for providers that encrypt by default, e.g. R2). */
  S3_SSE: z.enum(["AES256", "aws:kms", ""]).optional().transform((v) => (v ? v : undefined)),
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_GRAPH_API_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/, "must look like v26.0")
    .default("v26.0"),
  META_OAUTH_REDIRECT_URI: z.string().optional(),
  /** Optional Facebook Login for Business configuration id (used instead of `scope` when set). */
  META_LOGIN_CONFIG_ID: z.string().optional(),
  /** Background re-sync of every connected ad account when its data is older than this (hours). 0 disables. */
  META_AUTO_SYNC_HOURS: z.coerce.number().min(0).max(168).default(6),
  /** Email channel: none (default) | log (dev: prints to server log) | smtp | resend. */
  EMAIL_DRIVER: z.enum(["none", "log", "smtp", "resend"]).optional().transform((v) => v ?? "none"),
  /** e.g. "Apex Ads <no-reply@yourdomain.com>" */
  EMAIL_FROM: z.string().optional().transform((v) => v || undefined),
  /** smtps://user:pass@smtp.example.com:465 or smtp://user:pass@host:587 (STARTTLS). */
  SMTP_URL: z.string().optional().transform((v) => v || undefined),
  RESEND_API_KEY: z.string().optional().transform((v) => v || undefined),
  REDIS_URL: z.string().optional(),
  /**
   * inline = worker runs inside the web server (dev/PGlite); external = `npm run worker`;
   * serverless = jobs drained after requests/status polls (default on Vercel); off = no worker.
   */
  AI_WORKER_MODE: z.enum(["inline", "external", "serverless", "off"]).optional(),
  /** serverless mode: max jobs running at once across all function invocations (1–20, default 2). */
  WORKER_SERVERLESS_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),
  WORKER_POLL_MS: z.coerce.number().int().min(500).max(60_000).default(3000),
  /** Self sign-up from the login page: "approval" (account waits for an admin) or "off". Default approval. */
  SELF_SIGNUP: z.enum(["approval", "off"]).default("approval"),
  /** memory (single instance) | database (shared across instances). Default: database when DATABASE_URL is set. */
  RATE_LIMIT_STORE: z.enum(["memory", "database"]).optional(),
  /** Optional Sentry DSN (https://<key>@<host>/<projectId>); errors are scrubbed before sending. */
  SENTRY_DSN: z.url().optional().or(z.literal("").transform(() => undefined)),
  /** Deployment label for error reports, e.g. production / staging. */
  APP_ENVIRONMENT: z.string().max(40).optional().transform((v) => v || undefined),
  /** Release/version label for error reports (e.g. git SHA set by CI). */
  APP_RELEASE: z.string().max(80).optional().transform((v) => v || undefined),
  LOG_FORMAT: z.enum(["json", "pretty"]).optional(),
  /** Permanently delete soft-deleted, unreferenced media after this many days (0 = keep forever). */
  MEDIA_PURGE_DAYS: z.coerce.number().int().min(0).max(3650).default(30),
  /** Remind approvers this many hours before a review is due (0 = no reminders; overdue escalation still runs). */
  APPROVAL_REMINDER_HOURS: z.coerce.number().int().min(0).max(168).default(24),
  /** Number of reverse proxies in front of the app that append to X-Forwarded-For (0 = ignore the header). */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/** Validated server environment. Throws a readable error listing every invalid variable. */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${details}\nSee .env.example and SETUP.md.`);
  }
  if (parsed.data.NODE_ENV === "production" && !parsed.data.DATABASE_URL) {
    throw new Error("DATABASE_URL is required in production (embedded PGlite is for development only).");
  }
  if (parsed.data.STORAGE_DRIVER === "s3" && !parsed.data.S3_BUCKET) {
    throw new Error("Invalid environment configuration:\n  - S3_BUCKET: is required when STORAGE_DRIVER=s3\nSee .env.example and SETUP.md.");
  }
  const d = parsed.data;
  const emailIssue =
    (d.EMAIL_DRIVER === "smtp" || d.EMAIL_DRIVER === "resend") && !d.EMAIL_FROM
      ? "EMAIL_FROM: is required when EMAIL_DRIVER is smtp or resend"
      : d.EMAIL_DRIVER === "smtp" && !d.SMTP_URL
        ? "SMTP_URL: is required when EMAIL_DRIVER=smtp"
        : d.EMAIL_DRIVER === "resend" && !d.RESEND_API_KEY
          ? "RESEND_API_KEY: is required when EMAIL_DRIVER=resend"
          : null;
  if (emailIssue) throw new Error(`Invalid environment configuration:\n  - ${emailIssue}\nSee .env.example and SETUP.md.`);
  if (Boolean(parsed.data.S3_ACCESS_KEY_ID) !== Boolean(parsed.data.S3_SECRET_ACCESS_KEY)) {
    throw new Error("Invalid environment configuration:\n  - S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY: set both or neither\nSee .env.example and SETUP.md.");
  }
  cached = parsed.data;
  return cached;
}

export function rateLimitStore(): "memory" | "database" {
  const e = env();
  return e.RATE_LIMIT_STORE ?? (e.DATABASE_URL ? "database" : "memory");
}

/** Test helper: reset cached env after mutating process.env. */
export function resetEnvCache() {
  cached = undefined;
}
