import "server-only";
import { log, reportError } from "./index";

/**
 * Production startup checks. Problems are logged loudly (and reported), but don't stop the server:
 * a misconfigured role weakens defence-in-depth, it doesn't break the app-level isolation.
 */
export async function runStartupChecks() {
  try {
    const { env } = await import("@/server/config/env");
    const e = env();
    if (e.NODE_ENV !== "production") return;
    if (!e.APP_URL.startsWith("https://")) log("warn", "APP_URL is not https — secure cookies and HSTS require HTTPS in production");
    if (e.STORAGE_DRIVER === "local") log("warn", "STORAGE_DRIVER=local in production: uploads live on this instance's disk only. Use s3 for multi-instance or container deployments.");
    if (e.EMAIL_DRIVER === "none") log("info", "EMAIL_DRIVER=none: invite and password-reset emails are disabled");
    const { rlsStatus } = await import("@/server/db/client");
    const rls = await rlsStatus();
    if (!rls.enforced) {
      reportError(new Error(`Row-Level Security is NOT enforced for database role "${rls.role}": ${rls.reason}`), { source: "startup" });
    } else {
      log("info", "Row-Level Security enforced on secret_vault", { role: rls.role });
    }
  } catch (err) {
    reportError(err, { source: "startup" });
  }
}
