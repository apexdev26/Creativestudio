import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "@/server/config/env";
import { getDb, type DbOrTx } from "@/server/db/client";
import { aiGenerationJobs } from "@/server/db/schema";
import { AppError } from "@/server/http/errors";
import { decryptSecret, encryptSecret } from "@/server/security/crypto";
import { insertJob } from "@/server/modules/ai/queue";
import { APP_NAME_TOKEN, DEFAULT_BRANDING } from "@/lib/branding";

/**
 * Optional email channel (in-app notifications are always the primary channel).
 * Emails are queued as `email.send` jobs so delivery retries in the background and never blocks a request.
 * The message (which can contain one-time invite links) is AES-GCM encrypted inside the job row and
 * wiped after delivery.
 */

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

type Sender = (msg: EmailMessage & { from: string }) => Promise<void>;
let senderOverride: Sender | undefined;
/** Test hook: capture outgoing email instead of using the configured driver. */
export function setEmailSender(s: Sender | undefined) {
  senderOverride = s;
}

/** Email configured through the server's environment variables (EMAIL_DRIVER), ignoring saved SMTP settings. */
export function emailEnabled() {
  return Boolean(senderOverride) || env().EMAIL_DRIVER !== "none";
}

/**
 * Whether emails can be sent for an organization: its saved SMTP settings (Settings → Email delivery) or
 * the environment's EMAIL_DRIVER. `null` = the installation's organization (public pages).
 */
export async function emailAvailable(organizationId: string | null, db?: DbOrTx) {
  if (emailEnabled()) return true;
  const { smtpEnabled } = await import("./settings");
  return smtpEnabled(organizationId, db);
}

export function emailStatus() {
  const e = env();
  return { driver: senderOverride ? "test" : e.EMAIL_DRIVER, from: e.EMAIL_FROM ?? null };
}

let smtp: Transporter | undefined;

async function deliver(msg: EmailMessage, organizationId: string): Promise<string> {
  const e = env();
  if (senderOverride) {
    await senderOverride({ ...msg, from: e.EMAIL_FROM ?? "no-reply@localhost" });
    return "test";
  }
  // 1. SMTP settings saved by an administrator take precedence.
  const { getActiveSmtp, smtpTransport, smtpFrom, describeSmtpError } = await import("./settings");
  const smtpCfg = await getActiveSmtp(organizationId);
  if (smtpCfg) {
    const transport = smtpTransport(smtpCfg);
    try {
      await transport.sendMail({ from: smtpFrom(smtpCfg), to: msg.to, replyTo: smtpCfg.replyTo || undefined, subject: msg.subject, text: msg.text, html: msg.html });
    } catch (err) {
      const auth = (err as { code?: string }).code === "EAUTH";
      // Wrong credentials won't fix themselves on retry; network problems might.
      throw new AppError(auth ? "bad_request" : "upstream_error", describeSmtpError(err));
    } finally {
      transport.close();
    }
    return "settings-smtp";
  }
  // 2. Otherwise the server's environment variables (e.g. set on Vercel).
  await deliverViaEnv(msg);
  return e.EMAIL_DRIVER;
}

async function deliverViaEnv(msg: EmailMessage) {
  const e = env();
  const from = e.EMAIL_FROM ?? "no-reply@localhost";
  switch (e.EMAIL_DRIVER) {
    case "none":
      return;
    case "log": {
      // One-time links (invites, password resets) are live credentials: never write them to production logs.
      const text = e.NODE_ENV === "production" ? msg.text.replace(/([?&]token=)[^\s&]+/g, "$1[redacted]") : msg.text;
      console.info(`[email:log] to=${msg.to} subject=${JSON.stringify(msg.subject)}\n${text}`);
      return;
    }
    case "smtp": {
      smtp ??= nodemailer.createTransport(e.SMTP_URL!);
      await smtp.sendMail({ from, to: msg.to, subject: msg.subject, text: msg.text, html: msg.html });
      return;
    }
    case "resend": {
      let res: Response;
      try {
        res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${e.RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new AppError("upstream_error", "Could not reach the email provider.");
      }
      if (!res.ok) {
        const detail = ((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? `HTTP ${res.status}`;
        // 4xx (except 429) won't succeed on retry.
        throw new AppError(res.status >= 400 && res.status < 500 && res.status !== 429 ? "bad_request" : "upstream_error", `Email provider rejected the message: ${detail}`);
      }
      return;
    }
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Plain, escaped template. `link` must be an absolute https/http URL built by the server. */
export function renderEmail(opts: { title: string; body?: string | null; link?: string | null; linkLabel?: string; footer?: string }): Omit<EmailMessage, "to"> {
  const link = opts.link && /^https?:\/\//.test(opts.link) ? opts.link : null;
  const footer = opts.footer ?? `You receive this because email notifications are on for your ${APP_NAME_TOKEN} account. Turn them off under Notifications.`;
  const text = [opts.title, opts.body ?? "", link ? `${opts.linkLabel ?? "Open"}: ${link}` : "", "", footer].filter((l, i) => l || i > 2).join("\n");
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#111;max-width:560px;margin:auto;padding:24px">
<h2 style="font-size:18px;margin:0 0 12px">${esc(opts.title)}</h2>
${opts.body ? `<p style="white-space:pre-line;line-height:1.5">${esc(opts.body)}</p>` : ""}
${link ? `<p><a href="${esc(link)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${esc(opts.linkLabel ?? `Open in ${APP_NAME_TOKEN}`)}</a></p>
<p style="color:#666;font-size:12px;word-break:break-all">If the button doesn't work, copy this link into your browser:<br>${esc(link)}</p>` : ""}
<p style="color:#666;font-size:12px;margin-top:24px">${esc(footer)}</p></body></html>`;
  return { subject: opts.title.slice(0, 200), text, html };
}

export function absoluteLink(path: string | null | undefined) {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
  return `${new URL(env().APP_URL).origin}${path}`;
}

/** Replace the {{appName}} placeholder with the organization's branded app name. */
async function applyBranding(organizationId: string, msg: EmailMessage, db?: DbOrTx): Promise<EmailMessage> {
  if (![msg.subject, msg.text, msg.html].some((s) => s.includes(APP_NAME_TOKEN))) return msg;
  const { getBranding } = await import("@/server/modules/branding/service");
  const name = (await getBranding(organizationId, db).catch(() => null))?.appName ?? DEFAULT_BRANDING.appName;
  const plain = (s: string) => s.split(APP_NAME_TOKEN).join(name);
  return { ...msg, subject: plain(msg.subject), text: plain(msg.text), html: msg.html.split(APP_NAME_TOKEN).join(esc(name)) };
}

export async function queueEmail(organizationId: string, rawMsg: EmailMessage, db?: DbOrTx) {
  if (!(await emailAvailable(organizationId, db))) return null;
  if (!z.email().safeParse(rawMsg.to).success) return null;
  const msg = await applyBranding(organizationId, rawMsg, db);
  return insertJob({ organizationId, companyId: null, createdBy: null, jobType: "email.send", input: { enc: encryptSecret(JSON.stringify(msg), `email:${organizationId}`) }, maxAttempts: 5 }, db);
}

type Job = typeof aiGenerationJobs.$inferSelect;

async function runEmailJob(job: Job) {
  const enc = (job.input as { enc?: string }).enc;
  if (!enc) throw new AppError("bad_request", "Email payload missing (already sent or wiped).");
  const msg = JSON.parse(decryptSecret(enc, `email:${job.organizationId}`)) as EmailMessage;
  const via = await deliver(msg, job.organizationId);
  // Wipe the (encrypted) message — it may contain one-time links.
  const db = await getDb();
  await db.update(aiGenerationJobs).set({ input: { wiped: true } }).where(eq(aiGenerationJobs.id, job.id));
  return { delivered: true, driver: via };
}

export const EMAIL_JOB_HANDLERS = {
  "email.send": { label: "Email", system: true, notify: false, runSystem: runEmailJob },
};
