import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { addMember, bootstrapOrg, freshDb } from "./helpers";
import { createFakeMeta } from "./fake-meta";
import { createFakeAi } from "./fake-ai";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { resetEnvCache } from "@/server/config/env";
import { setMetaFetch } from "@/server/modules/meta/client";
import { setAiFetch } from "@/server/modules/ai/providers/types";
import { testProvider, upsertProvider } from "@/server/modules/ai/config";
import { handleOAuthCallback, startOAuth } from "@/server/modules/meta/connections";
import { discoverAssets, linkAsset } from "@/server/modules/meta/assets";
import { scheduleMetaSyncs, syncAdAccount } from "@/server/modules/meta/sync";
import { runWorkerOnce } from "@/server/modules/ai/jobs";
import { createCompany } from "@/server/modules/companies/service";
import { analyticsBreakdown, analyticsCsv, analyticsOverview, filterOptions } from "@/server/modules/analytics/service";
import { analyticsPdf } from "@/server/modules/analytics/pdf";
import { askAnalytics } from "@/server/modules/analytics/assistant";
import { adCreatives, aiGenerationJobs, auditLogs, campaigns, creativeVariations, insightBreakdowns, metaAdAccounts, reportingSnapshots } from "@/server/db/schema";

let db: Db;
let meta: ReturnType<typeof createFakeMeta>;
let ai: ReturnType<typeof createFakeAi>;
let owner: AuthContext;
let ohio: string;
let texas: string;
let ohioAcct: string;
let texasAcct: string;
const range = { from: "2026-11-15", to: "2026-11-24" };

beforeEach(async () => {
  process.env.META_APP_ID = "1234567890";
  process.env.META_APP_SECRET = "test-app-secret";
  resetEnvCache();
  db = await freshDb();
  meta = createFakeMeta();
  setMetaFetch(meta.fetchImpl);
  ai = createFakeAi();
  setAiFetch(ai.fetchImpl as never);
  ({ owner } = await bootstrapOrg());
  ohio = (await createCompany(owner, { name: "Homecare Ohio", metaAdAccountId: "act_1110001111", facebookPageId: "9000000001" })).id;
  texas = (await createCompany(owner, { name: "Homecare Texas" })).id;
  const { url } = await startOAuth(owner);
  const conn = await handleOAuthCallback(owner, { code: "good-code", state: new URL(url).searchParams.get("state")! });
  await discoverAssets(owner, conn.id);
  const accts = await db.select().from(metaAdAccounts);
  ohioAcct = accts.find((a) => a.actId === "act_1110001111")!.id;
  texasAcct = accts.find((a) => a.actId === "act_2220002222")!.id;
  await linkAsset(owner, { assetType: "ad_account", assetId: texasAcct, companyId: texas });
  await syncAdAccount(owner, ohioAcct);
});
afterEach(() => setAiFetch(undefined));

describe("insights sync", () => {
  it("stores campaign, ad and placement insights with engagement and conversion value", async () => {
    const adRows = await db.select().from(reportingSnapshots).where(eq(reportingSnapshots.level, "ad"));
    expect(adRows).toHaveLength(2);
    const day2 = adRows.find((r) => r.day === "2026-11-22")!;
    expect(day2.metrics).toMatchObject({ spend: 60, leads: 6, conversions: 2, conversionValue: 300 });
    expect(adRows.find((r) => r.day === "2026-11-21")!.metrics.engagement).toBe(25);
    expect(await db.select().from(insightBreakdowns)).toHaveLength(3);
  });

  it("schedules background syncs for stale accounts once per interval", async () => {
    await db.update(metaAdAccounts).set({ lastSyncedAt: new Date(Date.now() - 7 * 3600_000) });
    expect(await scheduleMetaSyncs()).toBe(2);
    expect(await scheduleMetaSyncs()).toBe(0); // same interval bucket → no duplicates
    const before = meta.calls.length;
    await runWorkerOnce("t", 10);
    expect(meta.calls.length).toBeGreaterThan(before);
    const jobs = await db.select().from(aiGenerationJobs).where(eq(aiGenerationJobs.jobType, "meta.sync_account"));
    expect(jobs.every((j) => j.status === "completed")).toBe(true);
    const [audit] = await db.select().from(auditLogs).where(and(eq(auditLogs.action, "meta.sync"), eq(auditLogs.entityId, texasAcct)));
    expect(audit).toMatchObject({ userId: null });
    expect((audit!.newValue as { scheduled?: boolean }).scheduled).toBe(true);
  });
});

describe("analytics queries", () => {
  it("returns totals, derived metrics, previous period and the daily series", async () => {
    const o = await analyticsOverview(owner, range);
    expect(o.currencies).toEqual(["USD"]);
    expect(o.totals[0]).toMatchObject({ spend: 100, impressions: 10000, clicks: 200, leads: 10, cpl: 10, ctr: 2 });
    expect(o.previous).toEqual([]);
    expect(o.series.map((s) => [s.key, s.spend])).toEqual([["2026-11-21", 40], ["2026-11-22", 60]]);
    expect(o.range).toMatchObject({ days: 10, prevFrom: "2026-11-05", prevTo: "2026-11-14" });
  });

  it("breaks down by campaign, ad, placement and time, with ROAS and filters", async () => {
    const byCampaign = await analyticsBreakdown(owner, { ...range, by: "campaign" });
    expect(byCampaign.rows[0]).toMatchObject({ label: "Leads Q4", spend: 100, objective: "OUTCOME_LEADS" });
    const byAd = await analyticsBreakdown(owner, { ...range, by: "ad" });
    expect(byAd.rows[0]).toMatchObject({ label: "Caregiver ad", spend: 100, conversionValue: 300, roas: 3 });
    const byPlacement = await analyticsBreakdown(owner, { ...range, by: "placement" });
    expect(byPlacement.rows.map((r) => [r.key, r.spend])).toEqual([["facebook:feed", 90], ["instagram:story", 10]]);
    const ig = await analyticsOverview(owner, { ...range, platform: "instagram" });
    expect(ig.totals[0]!.spend).toBe(10);
    const weeks = await analyticsBreakdown(owner, { ...range, by: "week" });
    expect(weeks.rows.reduce((s, r) => s + r.spend, 0)).toBe(100);
    const month = await analyticsBreakdown(owner, { ...range, by: "month" });
    expect(month.rows.map((r) => r.key)).toEqual(["2026-11"]);
    const [camp] = await db.select().from(campaigns).where(eq(campaigns.metaCampaignId, "c1"));
    expect((await analyticsOverview(owner, { ...range, campaignId: camp!.id, status: "PAUSED" })).totals).toEqual([]);
    await expect(analyticsBreakdown(owner, { ...range, by: "ad", platform: "facebook" })).rejects.toMatchObject({ code: "bad_request" });
  });

  it("attributes performance to app-made creatives", async () => {
    const [v] = await db.insert(creativeVariations).values({ organizationId: owner.organizationId, companyId: ohio, creativeType: "static_image", title: "Caregiver hero (app)", generationStatus: "completed" }).returning();
    await db.insert(adCreatives).values({ organizationId: owner.organizationId, companyId: ohio, adAccountId: ohioAcct, metaCreativeId: "cr1", name: "cr1", creativeVariationId: v!.id, creativeVersionNo: 1 });
    const r = await analyticsBreakdown(owner, { ...range, by: "creative", sort: "leads" });
    expect(r.rows[0]).toMatchObject({ label: "Caregiver hero (app)", leads: 10, creative_variation_id: v!.id });
  });

  it("never sums money across currencies", async () => {
    await db.update(metaAdAccounts).set({ currency: "EUR" }).where(eq(metaAdAccounts.id, texasAcct));
    await db.insert(reportingSnapshots).values({ organizationId: owner.organizationId, companyId: texas, adAccountId: texasAcct, level: "campaign", entityMetaId: "tx1", day: "2026-11-22", metrics: { spend: 50, impressions: 5000, reach: 4000, clicks: 50, linkClicks: 40, leads: 2, conversions: 0, videoViews: 0 } });
    const o = await analyticsOverview(owner, range);
    expect(o.mixedCurrency).toBe(true);
    expect(o.totals.map((t) => [t.currency, t.spend]).sort()).toEqual([["EUR", 50], ["USD", 100]]);
    const byCompany = await analyticsBreakdown(owner, { ...range, by: "company" });
    expect(byCompany.rows.map((r) => [r.label, r.currency])).toEqual([["Homecare Ohio", "USD"], ["Homecare Texas", "EUR"]]);
  });

  it("scopes data to companies with analytics.view", async () => {
    await db.insert(reportingSnapshots).values({ organizationId: owner.organizationId, companyId: texas, adAccountId: texasAcct, level: "campaign", entityMetaId: "tx1", day: "2026-11-22", metrics: { spend: 50, impressions: 5000, reach: 4000, clicks: 50, linkClicks: 40, leads: 2, conversions: 0, videoViews: 0 } });
    const analyst = await addMember(db, owner, "an@example.test", "analyst", [{ companyId: ohio }]);
    const o = await analyticsOverview(analyst, range);
    expect(o.totals.map((t) => t.spend)).toEqual([100]);
    expect((await filterOptions(analyst)).companies.map((c) => c.name)).toEqual(["Homecare Ohio"]);
    expect((await analyticsOverview(analyst, { ...range, companyId: texas })).totals).toEqual([]);
    const viewer = await addMember(db, owner, "v@example.test", "viewer", [{ companyId: ohio }]);
    await expect(analyticsOverview(viewer, range)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("exports", () => {
  it("exports CSV safely and requires data.export", async () => {
    await db.update(campaigns).set({ name: "=HYPERLINK(\"http://x\")" }).where(eq(campaigns.metaCampaignId, "c1"));
    const { csv, filename } = await analyticsCsv(owner, { ...range, by: "campaign" });
    expect(filename).toBe("apex-analytics-campaign-2026-11-15_to_2026-11-24.csv");
    expect(csv.split("\r\n")[1]).toMatch(/^"'=HYPERLINK/);
    const viewer = await addMember(db, owner, "v@example.test", "creative_manager", [{ companyId: ohio }]);
    await expect(analyticsCsv(viewer, range)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("renders a PDF report, including non-Latin names", async () => {
    await db.update(campaigns).set({ name: "Café ☕ 中文 campaign" }).where(eq(campaigns.metaCampaignId, "c1"));
    const { bytes, filename } = await analyticsPdf(owner, range, { organizationName: "Apex Agency", scopeLabel: "All companies" });
    expect(filename).toMatch(/\.pdf$/);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });
});

describe("AI analytics assistant", () => {
  it("answers from scoped data only and never applies recommendations", async () => {
    await upsertProvider(owner, { providerKey: "openai", apiKey: "sk-test-openai-1234", isDefault: true, defaultModels: { text: "gpt-test-1", analysis: "gpt-test-1" } });
    await testProvider(owner, "openai");
    await db.insert(reportingSnapshots).values({ organizationId: owner.organizationId, companyId: texas, adAccountId: texasAcct, level: "campaign", entityMetaId: "tx1", day: "2026-11-22", metrics: { spend: 50, impressions: 5000, reach: 4000, clicks: 50, linkClicks: 40, leads: 2, conversions: 0, videoViews: 0 } });
    const analyst = await addMember(db, owner, "an@example.test", "analyst", [{ companyId: ohio }]);
    const postsBefore = meta.posts().length;
    const r = await askAnalytics(analyst, { question: "Which campaign performed best this week?", days: 30 });
    expect(r.recommendations[0]).toMatchObject({ type: "scale_up", target: "Leads Q4" });
    expect(r.disclaimer).toMatch(/nothing has been changed/i);
    const call = ai.calls.find((c) => c.path === "/v1/chat/completions")!;
    const prompt = JSON.stringify(call.body);
    expect(prompt).toContain("Leads Q4");
    expect(prompt).not.toContain("Homecare Texas"); // other company's data never reaches the model
    expect(meta.posts().length).toBe(postsBefore); // nothing changed on Meta
  });

  it("does not call the AI when there is no data", async () => {
    await db.delete(reportingSnapshots);
    await db.delete(insightBreakdowns);
    const r = await askAnalytics(owner, { question: "Which campaign performed best?" });
    expect(r.provider).toBeNull();
    expect(r.answer).toMatch(/no synced/i);
    expect(ai.calls).toHaveLength(0);
  });
});
