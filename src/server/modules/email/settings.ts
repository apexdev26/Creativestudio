import "server-only";
import dns from "node:dns/promises";
import net from "node:net";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "@/server/config/env";
import { getDb, type DbOrTx } from "@/server/db/client";
import { organizations } from "@/server/db/schema";
import type { AuthContext } from "@/server/auth/context";
import { authorize } from "@/server/modules/rbac/access";
import { recordAudit } from "@/server/modules/audit/service";
import { AppError, badRequest, notFound } from "@/server/http/errors";
import { deleteSecret, getSecret, putSecret } from "@/server/security/vault";

/**
 * SMTP settings entered by a Super Administrator in Settings → Email delivery.
 *
 * Non-secret fields live in `organizations.settings.email`; the SMTP password lives in the RLS-protected,
 * AES-GCM encrypted `secret_vault` (owner type `email_smtp`) and is never returned to the browser.
 *
 * Precedence when sending: these settings (when switched on) → the server's environment variables
 * (`EMAIL_DRIVER` = smtp | resend | log, e.g. set on Vercel) → no email.
 */

export type SmtpSecurity = "starttls" | "ssl";

export interface StoredSmtp {
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string;
  fromEmail: string;
  fromName: string;
  replyTo: string;
  updatedAt?: string;
  lastTest?: { ok: boolean; at: string; message: string };
}

export interface SmtpConfig extends StoredSmtp {
  password: string | null;
}

const plain = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !/[<>"\u0000-\u001f\u007f]/.test(v), "Use plain text (no < > \" or control characters)");

const optionalEmail = z
  .string()
  .trim()
  .max(254)
  .transform((v) => v.toLowerCase())
  .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address");

export const smtpSettingsSchema = z.object({
  enabled: z.boolean(),
  host: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Enter the SMTP server, e.g. smtp.gmail.com")
    .max(253)
    .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, "Enter a host name such as smtp.gmail.com"),
  port: z.coerce.number().int().min(1).max(65535),
  security: z.enum(["starttls", "ssl"]),
  username: plain(254),
  /** Blank keeps the saved password. */
  password: z.string().max(512).optional().default(""),
  fromEmail: z.string().trim().toLowerCase().pipe(z.email("Enter a valid sender email").max(254)),
  fromName: plain(80),
  replyTo: optionalEmail.optional().default(""),
});

export type SmtpInput = z.input<typeof smtpSettingsSchema>;

const ownerRef = (organizationId: string) => ({ organizationId, ownerType: "email_smtp" as const, ownerId: organizationId });

function stored(settings: Record<string, unknown> | null | undefined): StoredSmtp | null {
  const e = settings?.email;
  return e && typeof e === "object" && typeof (e as StoredSmtp).host === "string" ? (e as StoredSmtp) : null;
}

async function loadOrg(organizationId: string | null, db?: DbOrTx) {
  const conn = db ?? (await getDb());
  const q = conn.select({ id: organizations.id, settings: organizations.settings }).from(organizations);
  const [row] = organizationId ? await q.where(eq(organizations.id, organizationId)) : await q.orderBy(asc(organizations.createdAt)).limit(1);
  return row ?? null;
}

/** Saved SMTP settings when they are switched on (with the decrypted password), else null. */
export async function getActiveSmtp(organizationId: string, db?: DbOrTx): Promise<SmtpConfig | null> {
  const org = await loadOrg(organizationId, db);
  const s = stored(org?.settings);
  if (!s?.enabled) return null;
  return { ...s, password: await getSecret(ownerRef(organizationId)) };
}

/** True when saved SMTP settings are switched on (cheap: no secret read). Pass null for the installation's organization. */
export async function smtpEnabled(organizationId: string | null, db?: DbOrTx) {
  try {
    return Boolean(stored((await loadOrg(organizationId, db))?.settings)?.enabled);
  } catch {
    return false;
  }
}

function envDelivery() {
  const e = env();
  if (e.EMAIL_DRIVER === "smtp") {
    let host = "SMTP";
    try {
      host = new URL(e.SMTP_URL!).hostname;
    } catch {
      /* keep generic label */
    }
    return { source: "environment" as const, label: `SMTP server ${host} (server environment variables)`, from: e.EMAIL_FROM ?? null };
  }
  if (e.EMAIL_DRIVER === "resend") return { source: "environment" as const, label: "Resend (server environment variables)", from: e.EMAIL_FROM ?? null };
  if (e.EMAIL_DRIVER === "log") return { source: "environment" as const, label: "Development log only — emails are printed, not sent (EMAIL_DRIVER=log)", from: null };
  return { source: "none" as const, label: "Not configured — no emails are sent", from: null };
}

/** For the Settings page: what's saved (no password) and which delivery is in effect. */
export async function getEmailSettings(ctx: AuthContext) {
  await authorize(ctx, "settings.manage");
  const org = await loadOrg(ctx.organizationId);
  if (!org) throw notFound("Organization");
  const s = stored(org.settings);
  const hasPassword = s ? Boolean(await getSecret(ownerRef(ctx.organizationId))) : false;
  const fallback = envDelivery();
  const active = s?.enabled
    ? { source: "settings" as const, label: `SMTP server ${s.host}:${s.port} (saved in Settings)`, from: s.fromEmail }
    : fallback;
  return {
    settings: s
      ? { enabled: s.enabled, host: s.host, port: s.port, security: s.security, username: s.username, fromEmail: s.fromEmail, fromName: s.fromName, replyTo: s.replyTo, updatedAt: s.updatedAt ?? null, lastTest: s.lastTest ?? null }
      : null,
    hasPassword,
    active,
    environment: fallback,
  };
}

async function writeStored(organizationId: string, next: StoredSmtp | null) {
  const db = await getDb();
  const org = await loadOrg(organizationId, db);
  if (!org) throw notFound("Organization");
  const settings = { ...(org.settings ?? {}) } as Record<string, unknown>;
  if (next) settings.email = next;
  else delete settings.email;
  await db.update(organizations).set({ settings }).where(eq(organizations.id, organizationId));
}

/**
 * The saved password may only be reused for the server and account it was entered for. Pointing the
 * settings at another host, port or username requires typing the password again, so the stored secret
 * can never be sent to a different (possibly attacker-controlled) server.
 */
function assertPasswordReuseAllowed(current: StoredSmtp | null, data: { host: string; port: number; username: string; password: string }) {
  if (data.password || !data.username) return;
  if (current && current.host === data.host && current.port === data.port && current.username === data.username) return;
  throw new AppError("validation_failed", "Enter the SMTP password again — the server, port or username changed.", { fieldErrors: { password: ["Required when the server or username changes"] } });
}

export async function saveEmailSettings(ctx: AuthContext, raw: unknown) {
  await authorize(ctx, "settings.manage");
  const data = smtpSettingsSchema.parse(raw);
  const org = await loadOrg(ctx.organizationId);
  if (!org) throw notFound("Organization");
  const current = stored(org.settings);
  assertPasswordReuseAllowed(current, data);
  if (data.password) await putSecret(ownerRef(ctx.organizationId), data.password);
  const hasPassword = Boolean(data.password) || Boolean(await getSecret(ownerRef(ctx.organizationId)));
  if (data.username && !hasPassword) throw new AppError("validation_failed", "Enter the SMTP password.", { fieldErrors: { password: ["Required"] } });
  if (data.enabled) await assertPublicHost(data.host);
  const sameServer = current && current.host === data.host && current.port === data.port && current.username === data.username && !data.password;
  const next: StoredSmtp = {
    enabled: data.enabled,
    host: data.host,
    port: data.port,
    security: data.security,
    username: data.username,
    fromEmail: data.fromEmail,
    fromName: data.fromName,
    replyTo: data.replyTo,
    updatedAt: new Date().toISOString(),
    // A test result only stays meaningful while the server and credentials are unchanged.
    ...(sameServer && current?.lastTest ? { lastTest: current.lastTest } : {}),
  };
  await writeStored(ctx.organizationId, next);
  await recordAudit(ctx, {
    action: "settings.email_update",
    entityType: "organization",
    entityId: ctx.organizationId,
    previousValue: current ? { enabled: current.enabled, host: current.host, port: current.port, username: current.username, fromEmail: current.fromEmail } : null,
    newValue: { enabled: next.enabled, host: next.host, port: next.port, username: next.username, fromEmail: next.fromEmail, passwordChanged: Boolean(data.password) },
  });
  return getEmailSettings(ctx);
}

export async function removeEmailSettings(ctx: AuthContext) {
  await authorize(ctx, "settings.manage");
  await writeStored(ctx.organizationId, null);
  await deleteSecret(ownerRef(ctx.organizationId));
  await recordAudit(ctx, { action: "settings.email_remove", entityType: "organization", entityId: ctx.organizationId });
  return getEmailSettings(ctx);
}

// ── Sending ────────────────────────────────────────────────────────────────────

const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./];
function isPrivateAddress(ip: string) {
  if (net.isIPv4(ip)) return PRIVATE_V4.some((r) => r.test(ip));
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80");
}

/**
 * The SMTP host is typed in by an administrator, so in production make sure it is a public mail server and
 * not an internal address of the hosting platform (server-side request forgery).
 */
export async function assertPublicHost(host: string) {
  if (env().NODE_ENV !== "production") return;
  let addrs: { address: string }[];
  try {
    addrs = await dns.lookup(host, { all: true });
  } catch {
    throw new AppError("validation_failed", `Couldn't find the SMTP server "${host}". Check the host name.`, { fieldErrors: { host: ["Host not found"] } });
  }
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) {
    throw new AppError("validation_failed", "Use a public SMTP server (internal or private addresses aren't allowed).", { fieldErrors: { host: ["Not a public address"] } });
  }
}

export type SmtpTransportOptions = {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  auth?: { user: string; pass: string };
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
  tls: { minVersion: "TLSv1.2"; servername?: string };
};
type TransportLike = Pick<Transporter, "sendMail" | "close">;
let transportFactory: ((opts: SmtpTransportOptions) => TransportLike) | undefined;
/** Test hook: capture SMTP connections instead of opening real ones. */
export function setSmtpTransportFactory(f: typeof transportFactory) {
  transportFactory = f;
}

export function smtpTransport(c: SmtpConfig): TransportLike {
  const opts: SmtpTransportOptions = {
    host: c.host,
    port: c.port,
    // 465 = TLS from the first byte; 587 = STARTTLS, and refuse to continue if the server can't upgrade.
    secure: c.security === "ssl",
    requireTLS: c.security === "starttls",
    auth: c.username ? { user: c.username, pass: c.password ?? "" } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    tls: { minVersion: "TLSv1.2", ...(net.isIP(c.host) ? {} : { servername: c.host }) },
  };
  return transportFactory ? transportFactory(opts) : nodemailer.createTransport(opts);
}

export function smtpFrom(c: Pick<StoredSmtp, "fromEmail" | "fromName">) {
  return c.fromName ? { name: c.fromName, address: c.fromEmail } : c.fromEmail;
}

/** Short, credential-free description of an SMTP failure for administrators. */
export function describeSmtpError(e: unknown) {
  const err = e as { code?: string; responseCode?: number; response?: string; message?: string };
  const code = err?.code;
  if (code === "EAUTH" || err?.responseCode === 535 || err?.responseCode === 534)
    return "The SMTP server rejected the username or password. For Gmail / Google Workspace and Microsoft 365 use an app password.";
  if (code === "ESOCKET" && /wrong version number|ssl/i.test(err?.message ?? "")) return "TLS mismatch: use STARTTLS with port 587, or SSL/TLS with port 465.";
  if (code === "ETIMEDOUT" || code === "ECONNECTION" || code === "ESOCKET") return "Couldn't connect to the SMTP server. Check the host and port (587 STARTTLS or 465 SSL/TLS).";
  if (code === "EDNS" || code === "ENOTFOUND") return "SMTP server not found. Check the host name.";
  if (err?.responseCode && err.response) return `The SMTP server refused the message: ${err.response.replace(/\s+/g, " ").slice(0, 200)}`;
  return "Sending failed. Check the SMTP settings.";
}

/**
 * Send a test email to the administrator, synchronously, with the submitted settings (blank password =
 * the saved one). Records the result next to the saved settings when the server is unchanged.
 */
export async function sendTestEmail(ctx: AuthContext, raw: unknown) {
  await authorize(ctx, "settings.manage");
  const data = smtpSettingsSchema.parse(raw);
  assertPasswordReuseAllowed(stored((await loadOrg(ctx.organizationId))?.settings), data);
  await assertPublicHost(data.host);
  const password = data.password || (await getSecret(ownerRef(ctx.organizationId)));
  if (data.username && !password) throw new AppError("validation_failed", "Enter the SMTP password.", { fieldErrors: { password: ["Required"] } });
  const { getBranding } = await import("@/server/modules/branding/service");
  const appName = (await getBranding(ctx.organizationId)).appName;
  const config: SmtpConfig = { ...data, password };
  const transport = smtpTransport(config);
  let result: { ok: boolean; message: string };
  try {
    await transport.sendMail({
      from: smtpFrom({ fromEmail: data.fromEmail, fromName: data.fromName || appName }),
      to: ctx.email,
      replyTo: data.replyTo || undefined,
      subject: `${appName}: test email`,
      text: `This is a test email from ${appName}.\n\nYour SMTP settings work: invitations, password resets and notifications will be sent from ${data.fromEmail} via ${data.host}:${data.port}.`,
    });
    result = { ok: true, message: `Test email sent to ${ctx.email}. Check the inbox (and spam folder).` };
  } catch (e) {
    result = { ok: false, message: describeSmtpError(e) };
  } finally {
    transport.close();
  }
  const org = await loadOrg(ctx.organizationId);
  const current = stored(org?.settings);
  if (current && current.host === data.host && current.port === data.port && current.username === data.username && !data.password) {
    await writeStored(ctx.organizationId, { ...current, lastTest: { ok: result.ok, at: new Date().toISOString(), message: result.message } });
  }
  await recordAudit(ctx, { action: "settings.email_test", entityType: "organization", entityId: ctx.organizationId, status: result.ok ? "success" : "failure", newValue: { host: data.host, port: data.port } });
  if (!result.ok) throw badRequest(result.message);
  return result;
}
