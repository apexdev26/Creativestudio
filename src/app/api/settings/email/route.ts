import { apiRoute, readJson } from "@/server/http/route";
import { getEmailSettings, removeEmailSettings, saveEmailSettings } from "@/server/modules/email/settings";

/** Saved SMTP settings (never the password) and which email delivery is in effect — `settings.manage`. */
export const GET = apiRoute(async (_req, { ctx }) => getEmailSettings(ctx));

/** { enabled, host, port, security, username, password?, fromEmail, fromName, replyTo } — blank password keeps the saved one. */
export const PUT = apiRoute(async (req, { ctx }) => saveEmailSettings(ctx, await readJson(req)));

/** Remove the saved SMTP settings and password (delivery falls back to the server's environment variables). */
export const DELETE = apiRoute(async (_req, { ctx }) => removeEmailSettings(ctx));
