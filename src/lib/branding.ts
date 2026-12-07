/**
 * White-label branding (client-safe). The values below are only the defaults shown until a Super
 * Administrator (permission `settings.manage`) changes them in Settings → Branding; edits are stored
 * per organization in `organizations.settings.branding`.
 */
export interface Branding {
  /** Product name shown in the header, browser tab, sign-in page, emails, PDFs and authenticator apps. */
  appName: string;
  /** Company that owns the brand; used in the copyright line. */
  companyName: string;
  /** Text after "© <year> <companyName>." in the footer (may be empty). */
  copyrightText: string;
  /** URL of the logo image (custom upload or the default). */
  logoUrl: string;
  /** True when a custom logo has been uploaded. */
  hasCustomLogo: boolean;
  /** Set by the server when rendering, so the footer year is identical on server and client. */
  year?: number;
}

export const DEFAULT_LOGO_URL = "/brand/default-logo.jpg";

export const DEFAULT_BRANDING: Branding = {
  appName: "Koda Creative Studio",
  companyName: "Bright Koda",
  copyrightText: "Bright Koda is a brand of Swing Capital LLC.",
  logoUrl: DEFAULT_LOGO_URL,
  hasCustomLogo: false,
};

/** Footer line, e.g. "© 2026 Bright Koda. Bright Koda is a brand of Swing Capital LLC." */
export function copyrightLine(b: Pick<Branding, "companyName" | "copyrightText">, year = new Date().getUTCFullYear()) {
  return [`© ${year} ${b.companyName}.`, b.copyrightText.trim()].filter(Boolean).join(" ");
}

/** Placeholder replaced by the organization's app name when an email is queued. */
export const APP_NAME_TOKEN = "{{appName}}";
