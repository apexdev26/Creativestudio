import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { addMember, bootstrapOrg, freshDb } from "./helpers";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { getBranding, getInstallationBranding, getInstallationLogo, removeBrandingLogo, updateBranding, uploadBrandingLogo } from "@/server/modules/branding/service";
import { copyrightLine, DEFAULT_BRANDING } from "@/lib/branding";
import { queueEmail, renderEmail, setEmailSender } from "@/server/modules/email/service";
import { runWorkerOnce } from "@/server/modules/ai/jobs";
import { auditLogs, organizations } from "@/server/db/schema";
import { startMfaEnrollment } from "@/server/modules/auth/mfa";
import { APP_NAME_TOKEN } from "@/lib/branding";

let db: Db;
let owner: AuthContext;

beforeEach(async () => {
  db = await freshDb();
  ({ owner } = await bootstrapOrg());
});
afterEach(() => setEmailSender(undefined));

const png = (w = 800, h = 600) => sharp({ create: { width: w, height: h, channels: 3, background: "#e86b2a" } }).png().toBuffer();
const file = async (buf: Buffer, name = "logo.png", type = "image/png") => new File([new Uint8Array(buf)], name, { type });

describe("branding", () => {
  it("defaults to Koda Creative Studio / Bright Koda with the copyright line", async () => {
    const b = await getBranding(owner.organizationId);
    expect(b).toMatchObject({ appName: "Koda Creative Studio", companyName: "Bright Koda", hasCustomLogo: false, logoUrl: DEFAULT_BRANDING.logoUrl });
    expect(copyrightLine(b, 2026)).toBe("© 2026 Bright Koda. Bright Koda is a brand of Swing Capital LLC.");
    expect(copyrightLine({ companyName: "X Co", copyrightText: "" }, 2026)).toBe("© 2026 X Co.");
  });

  it("only users with settings.manage (Super Administrator) can change it; changes are validated and audited", async () => {
    const admin = await addMember(db, owner, "admin@example.test", "admin");
    await expect(updateBranding(admin, { appName: "Hijack", companyName: "X", copyrightText: "" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(uploadBrandingLogo(admin, await file(await png()))).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateBranding(owner, { appName: "<script>", companyName: "Bright Koda", copyrightText: "" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(updateBranding(owner, { appName: "A", companyName: "Bright Koda", copyrightText: "" })).rejects.toMatchObject({ name: "ZodError" });

    const b = await updateBranding(owner, { appName: " Koda Studio ", companyName: "Bright Koda Ltd", copyrightText: "A brand of Example Holdings." });
    expect(b).toMatchObject({ appName: "Koda Studio", companyName: "Bright Koda Ltd" });
    expect(await getInstallationBranding()).toMatchObject({ appName: "Koda Studio" });
    // Other organization settings are preserved.
    const [org] = await db.select().from(organizations).where(eq(organizations.id, owner.organizationId));
    expect((org!.settings as { branding: { appName: string } }).branding.appName).toBe("Koda Studio");
    expect((await db.select().from(auditLogs).where(eq(auditLogs.action, "branding.update"))).length).toBe(1);
  });

  it("re-encodes uploaded logos (max 512 px PNG), rejects non-images, and can restore the default", async () => {
    await expect(uploadBrandingLogo(owner, await file(Buffer.from("<svg onload=alert(1)>"), "x.svg", "image/svg+xml"))).rejects.toMatchObject({ code: "bad_request" });
    const b = await uploadBrandingLogo(owner, await file(await png(1200, 1200), "big.jpg", "image/jpeg"));
    expect(b.hasCustomLogo).toBe(true);
    expect(b.logoUrl).toMatch(/^\/api\/branding\/logo\?v=\d+$/);
    const bytes = await getInstallationLogo();
    const meta = await sharp(bytes!).metadata();
    expect(meta.format).toBe("png");
    expect(Math.max(meta.width!, meta.height!)).toBe(512);
    const restored = await removeBrandingLogo(owner);
    expect(restored).toMatchObject({ hasCustomLogo: false, logoUrl: DEFAULT_BRANDING.logoUrl });
    expect(await getInstallationLogo()).toBeNull();
  });

  it("emails and authenticator labels use the branded app name", async () => {
    await updateBranding(owner, { appName: "Koda Creative Studio", companyName: "Bright Koda", copyrightText: "" });
    const sent: { subject: string; html: string; text: string }[] = [];
    setEmailSender(async (m) => void sent.push(m));
    await queueEmail(owner.organizationId, { to: "x@example.test", ...renderEmail({ title: `Welcome to ${APP_NAME_TOKEN}`, body: "Hi", link: "http://localhost:3000/dashboard" }) });
    while (await runWorkerOnce("t", 5)) {
      /* deliver */
    }
    expect(sent[0]!.subject).toBe("Welcome to Koda Creative Studio");
    expect(sent[0]!.html).toContain("Open in Koda Creative Studio");
    expect(sent[0]!.text).not.toContain(APP_NAME_TOKEN);
    expect(sent[0]!.text).toContain("your Koda Creative Studio account");
    const { otpauthUrl } = await startMfaEnrollment(owner);
    expect(decodeURIComponent(otpauthUrl)).toContain("issuer=Koda Creative Studio");
    // The label shows the branding company name, not the organization name typed at setup.
    expect(decodeURIComponent(otpauthUrl)).toContain("Koda Creative Studio (Bright Koda):");
  });
});
