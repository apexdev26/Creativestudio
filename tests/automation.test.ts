import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { addMember, bootstrapOrg, freshDb } from "./helpers";
import { createFakeMeta } from "./fake-meta";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { resetEnvCache } from "@/server/config/env";
import { setMetaFetch } from "@/server/modules/meta/client";
import { handleOAuthCallback, startOAuth } from "@/server/modules/meta/connections";
import { discoverAssets } from "@/server/modules/meta/assets";
import { syncAdAccount } from "@/server/modules/meta/sync";
import { runWorkerOnce } from "@/server/modules/ai/jobs";
import { createCompany } from "@/server/modules/companies/service";
import { uploadMedia } from "@/server/modules/media/service";
import { contentOf, createVersion } from "@/server/modules/creatives/shared";
import { decide, submitForApproval } from "@/server/modules/approvals/service";
import {
  applyRecommendation,
  createWorkflow,
  dismissRecommendation,
  getRun,
  getRunArtifact,
  listRecommendations,
  listRuns,
  listWorkflows,
  runWorkflowNow,
  setSpendChanges,
  updateWorkflow,
} from "@/server/modules/automation/service";
import { scheduleAutomations } from "@/server/modules/automation/engine";
import { TEMPLATES, computeNextRun } from "@/lib/automation-catalog";
import { adDrafts, automationWorkflows, campaigns, creativeVariations, metaAdAccounts, notifications, reportingSnapshots, users } from "@/server/db/schema";

let db: Db;
let meta: ReturnType<typeof createFakeMeta>;
let owner: AuthContext;
let ohio: string;
let acct: string;
const template = (k: string) => structuredClone(TEMPLATES.find((t) => t.key === k)!.workflow);

async function drain() {
  for (let i = 0; i < 20; i++) if ((await runWorkerOnce("t", 50)) === 0) return;
}

async function approvedCreative() {
  const feed = await uploadMedia(owner, { companyId: ohio }, new File([new Uint8Array(await sharp({ create: { width: 1080, height: 1080, channels: 3, background: "#123456" } }).png().toBuffer())], "f.png", { type: "image/png" }));
  const [v] = await db
    .insert(creativeVariations)
    .values({ organizationId: owner.organizationId, companyId: ohio, creativeType: "static_image", title: "Caregiver ad", headline: "Care at home", primaryText: "Support for families.", cta: "LEARN_MORE", destinationUrl: "https://ohio.example.com", generationStatus: "completed", createdBy: owner.userId })
    .returning();
  const { variation } = await createVersion(db, v!, { content: contentOf(v!), assets: [{ mediaId: feed.id, role: "primary", sizeKey: "1080x1080", width: 1080, height: 1080 }], changeNote: "Generated", createdBy: owner.userId });
  return variation;
}

/** Extra synthetic campaigns: c2 (spend, no leads), c3 (high CPL). c1 from the fake: $100 for 10 leads, $50/day budget. */
async function seedPerformance() {
  for (const [meta_, name, budget, spend, leads] of [
    ["c2", "Zero Leads", 4000, 200, 0],
    ["c3", "Expensive Leads", 6000, 300, 3],
  ] as const) {
    await db.insert(campaigns).values({ organizationId: owner.organizationId, companyId: ohio, adAccountId: acct, metaCampaignId: meta_, name, objective: "OUTCOME_LEADS", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: budget });
    meta.state.budgets.set(meta_, String(budget)); // live Meta budget matches the local mirror
    await db.insert(reportingSnapshots).values({ organizationId: owner.organizationId, companyId: ohio, adAccountId: acct, level: "campaign", entityMetaId: meta_, day: new Date(Date.now() - 86400_000).toISOString().slice(0, 10), metrics: { spend, impressions: 20000, reach: 15000, clicks: 300, linkClicks: 200, leads, conversions: 0, videoViews: 0 } });
  }
  // Move the fake's c1 data (fixed dates) into the analysis window, via placeholder days so the moves can't
  // collide with each other whatever today's date is.
  const c1 = (day: string) => and(eq(reportingSnapshots.entityMetaId, "c1"), eq(reportingSnapshots.day, day));
  await db.update(reportingSnapshots).set({ day: "2000-01-01" }).where(c1("2026-11-21"));
  await db.update(reportingSnapshots).set({ day: "2000-01-02" }).where(c1("2026-11-22"));
  await db.update(reportingSnapshots).set({ day: new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10) }).where(c1("2000-01-01"));
  await db.update(reportingSnapshots).set({ day: new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10) }).where(c1("2000-01-02"));
}

beforeEach(async () => {
  process.env.META_APP_ID = "1234567890";
  process.env.META_APP_SECRET = "test-app-secret";
  resetEnvCache();
  db = await freshDb();
  meta = createFakeMeta();
  setMetaFetch(meta.fetchImpl);
  ({ owner } = await bootstrapOrg());
  ohio = (await createCompany(owner, { name: "Homecare Ohio", website: "https://ohio.example.com", metaAdAccountId: "act_1110001111", facebookPageId: "9000000001" })).id;
  const { url } = await startOAuth(owner);
  const conn = await handleOAuthCallback(owner, { code: "good-code", state: new URL(url).searchParams.get("state")! });
  await discoverAssets(owner, conn.id);
  acct = (await db.select().from(metaAdAccounts).where(eq(metaAdAccounts.actId, "act_1110001111")))[0]!.id;
  await syncAdAccount(owner, acct);
});

describe("workflow management", () => {
  it("validates workflows and scopes them by company permission", async () => {
    await expect(createWorkflow(owner, { ...template("B"), trigger: { type: "event", event: "creative.generated" }, companyId: null })).rejects.toMatchObject({ name: "ZodError" });
    await expect(createWorkflow(owner, { ...template("D"), actions: [{ type: "submit_for_approval", params: {} }], companyId: null })).rejects.toMatchObject({ name: "ZodError" });
    const mm = await addMember(db, owner, "mm@example.test", "marketing_manager", [{ companyId: ohio }]);
    // marketing_manager holds automation.manage org-wide via its role but only accesses Ohio.
    const scoped = await createWorkflow(mm, { ...template("C"), companyId: ohio });
    expect(scoped.ownerId).toBe(mm.userId);
    const texas = (await createCompany(owner, { name: "Homecare Texas" })).id;
    await expect(createWorkflow(mm, { ...template("C"), companyId: texas })).rejects.toMatchObject({ code: "not_found" });
    const cm = await addMember(db, owner, "cm@example.test", "creative_manager", [{ companyId: ohio }]);
    await expect(createWorkflow(cm, { ...template("C"), companyId: ohio })).rejects.toMatchObject({ code: "forbidden" });
    const ownerWf = await createWorkflow(owner, { ...template("C"), companyId: texas });
    expect((await listWorkflows(mm)).map((w) => w.id)).not.toContain(ownerWf.id);
  });

  it("computes next scheduled runs in UTC", () => {
    const mon0600 = new Date("2026-11-23T06:00:00Z"); // a Monday
    expect(computeNextRun({ frequency: "weekly", weekday: 1, hour: 7 }, mon0600).toISOString()).toBe("2026-11-23T07:00:00.000Z");
    expect(computeNextRun({ frequency: "weekly", weekday: 1, hour: 7 }, new Date("2026-11-23T07:00:00Z")).toISOString()).toBe("2026-11-30T07:00:00.000Z");
    expect(computeNextRun({ frequency: "daily", hour: 8 }, new Date("2026-11-23T09:00:00Z")).toISOString()).toBe("2026-11-24T08:00:00.000Z");
    expect(computeNextRun({ frequency: "monthly", dayOfMonth: 1, hour: 6 }, new Date("2026-11-23T09:00:00Z")).toISOString()).toBe("2026-12-01T06:00:00.000Z");
  });
});

describe("event workflows", () => {
  it("B: approved creative → ad draft + notify the marketing team", async () => {
    const adv = await addMember(db, owner, "adv@example.test", "advertiser", [{ companyId: ohio }]);
    await createWorkflow(owner, { ...template("B"), companyId: null });
    const v = await approvedCreative();
    await submitForApproval(owner, v.id, { approverIds: [owner.userId] });
    await decide(owner, v.id, { decision: "approved", versionNo: 1 });
    await drain();
    const [run] = await listRuns(owner);
    expect(run).toMatchObject({ status: "succeeded", triggerType: "event" });
    expect(run!.steps.map((s) => [s.type, s.status])).toEqual([["create_ad_draft", "succeeded"], ["notify", "succeeded"]]);
    const drafts = await db.select().from(adDrafts).where(eq(adDrafts.creativeVariationId, v.id));
    expect(drafts).toHaveLength(1);
    const [n] = await db.select().from(notifications).where(and(eq(notifications.userId, adv.userId), eq(notifications.type, "automation.notify")));
    expect(n).toMatchObject({ title: "“Caregiver ad” was approved — an ad draft is ready (Homecare Ohio)", link: `/publishing/${drafts[0]!.id}` });
  });

  it("does not run disabled workflows or workflows scoped to other companies", async () => {
    const texas = (await createCompany(owner, { name: "Homecare Texas" })).id;
    await createWorkflow(owner, { ...template("B"), companyId: texas });
    await createWorkflow(owner, { ...template("B"), companyId: null, isEnabled: false });
    const v = await approvedCreative();
    await submitForApproval(owner, v.id, { approverIds: [owner.userId] });
    await decide(owner, v.id, { decision: "approved", versionNo: 1 });
    await drain();
    expect(await listRuns(owner)).toHaveLength(0);
  });

  it("fails runs whose owner is no longer active", async () => {
    const mm = await addMember(db, owner, "mm@example.test", "marketing_manager", [{ companyId: ohio }]);
    const wf = await createWorkflow(mm, { ...template("C"), companyId: ohio, trigger: { type: "manual" } });
    await db.update(users).set({ status: "deactivated" }).where(eq(users.id, mm.userId));
    await runWorkflowNow(owner, wf.id);
    await drain();
    expect((await listRuns(owner))[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/owner is no longer active/) });
  });
});

describe("scheduled workflows", () => {
  it("D: weekly report — scheduled once, fetches metrics, builds the PDF, restricts the file", async () => {
    const wf = await createWorkflow(owner, { ...template("D"), actions: template("D").actions.map((a) => (a.type === "generate_report" ? { ...a, params: { days: 7, includeAiSummary: false } } : a)), companyId: null });
    expect(wf.nextRunAt!.getUTCDay()).toBe(1);
    await db.update(automationWorkflows).set({ nextRunAt: new Date(Date.now() - 60_000) }).where(eq(automationWorkflows.id, wf.id));
    expect(await scheduleAutomations()).toBe(1);
    expect(await scheduleAutomations()).toBe(0);
    const [after] = await db.select().from(automationWorkflows).where(eq(automationWorkflows.id, wf.id));
    expect(after!.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
    const syncsBefore = meta.calls.filter((c) => c.path === "act_1110001111/campaigns").length;
    await drain();
    const [run] = await listRuns(owner);
    expect(run!.steps.map((s) => [s.type, s.status])).toEqual([["sync_meta", "succeeded"], ["generate_report", "succeeded"], ["notify", "succeeded"]]);
    expect(meta.calls.filter((c) => c.path === "act_1110001111/campaigns").length).toBe(syncsBefore + 1);
    const file = await getRunArtifact(owner, run!.id, 0);
    expect(file.data.subarray(0, 5).toString()).toBe("%PDF-");
    const analyst = await addMember(db, owner, "an@example.test", "analyst", [{ companyId: ohio }]);
    await expect(getRunArtifact(analyst, run!.id, 0)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("performance recommendations (E)", () => {
  async function runE(params: Record<string, unknown> = {}) {
    const wf = await createWorkflow(owner, { name: "Recs", companyId: ohio, trigger: { type: "manual" }, actions: [{ type: "analyze_performance", params: { days: 14, minSpend: 50, ...params } }] });
    await runWorkflowNow(owner, wf.id);
    await drain();
    return wf;
  }

  it("creates rule-based recommendations without touching Meta", async () => {
    await seedPerformance();
    const postsBefore = meta.posts().length;
    await runE();
    const recs = (await listRecommendations(owner)).map((r) => [r.r.kind, r.r.targetName]);
    expect(recs.sort()).toEqual([["budget_decrease", "Expensive Leads"], ["budget_increase", "Leads Q4"], ["pause_campaign", "Zero Leads"]].sort());
    expect(meta.posts().length).toBe(postsBefore);
    const dec = (await listRecommendations(owner)).find((r) => r.r.kind === "budget_decrease")!;
    expect(dec.r.params).toMatchObject({ currentDailyBudget: 6000, proposedDailyBudget: 4800 });
    // Re-running doesn't duplicate open recommendations.
    await runE();
    expect(await listRecommendations(owner)).toHaveLength(3);
  });

  it("applies recommendations through the normal Meta path (budget changes need confirmation)", async () => {
    await seedPerformance();
    await runE();
    const recs = await listRecommendations(owner);
    const pause = recs.find((r) => r.r.kind === "pause_campaign")!;
    expect(await applyRecommendation(owner, pause.r.id)).toEqual({ status: "applied" });
    expect(meta.posts().find((p) => p.path === "c2")!.params.status).toBe("PAUSED");
    const inc = recs.find((r) => r.r.kind === "budget_increase")!;
    const first = (await applyRecommendation(owner, inc.r.id)) as { status: string; confirmationToken: string };
    expect(first.status).toBe("confirmation_required");
    expect(meta.posts().some((p) => p.path === "c1" && p.params.daily_budget)).toBe(false);
    expect(await applyRecommendation(owner, inc.r.id, { confirmationToken: first.confirmationToken })).toEqual({ status: "applied" });
    expect(meta.posts().find((p) => p.path === "c1" && p.params.daily_budget)!.params.daily_budget).toBe("6000");
    const viewer = await addMember(db, owner, "v@example.test", "viewer", [{ companyId: ohio }]);
    const dec = recs.find((r) => r.r.kind === "budget_decrease")!;
    await expect(dismissRecommendation(viewer, dec.r.id)).rejects.toMatchObject({ code: "forbidden" });
    await dismissRecommendation(owner, dec.r.id);
    expect((await listRecommendations(owner, { status: "dismissed" })).map((r) => r.r.id)).toEqual([dec.r.id]);
  });

  it("auto-applies only pauses and budget decreases, only after an authorised opt-in", async () => {
    await seedPerformance();
    const wf = await createWorkflow(owner, { name: "Auto", companyId: ohio, trigger: { type: "manual" }, actions: [{ type: "analyze_performance", params: { days: 14, autoApply: { pause: true, budgetDecrease: true } } }] });
    const cm = await addMember(db, owner, "cm@example.test", "creative_manager", [{ companyId: ohio }]);
    await expect(setSpendChanges(cm, wf.id, { enabled: true, acknowledge: true })).rejects.toMatchObject({ code: "forbidden" });
    await expect(setSpendChanges(owner, wf.id, { enabled: true })).rejects.toMatchObject({ name: "ZodError" });
    // Without the opt-in nothing is changed automatically.
    await runWorkflowNow(owner, wf.id);
    await drain();
    expect(meta.posts().some((p) => p.path === "c2" || p.path === "c3")).toBe(false);
    await db.delete((await import("@/server/db/schema")).automationRecommendations);
    await setSpendChanges(owner, wf.id, { enabled: true, acknowledge: true });
    await runWorkflowNow(owner, wf.id);
    await drain();
    const applied = await listRecommendations(owner, { status: "applied" });
    expect(applied.map((r) => r.r.kind).sort()).toEqual(["budget_decrease", "pause_campaign"]);
    expect(applied.every((r) => r.r.autoApplied)).toBe(true);
    expect(meta.posts().find((p) => p.path === "c3")!.params.daily_budget).toBe("4800");
    // Increases are never automatic.
    expect((await listRecommendations(owner)).map((r) => r.r.kind)).toEqual(["budget_increase"]);
    const run = (await listRuns(owner))[0]!;
    expect((await getRun(owner, run.id)).recommendations.map((x) => x.companyName)).toEqual(["Homecare Ohio", "Homecare Ohio", "Homecare Ohio"]);
    // Editing the workflow switches automatic changes off again.
    const edited = await updateWorkflow(owner, wf.id, { name: "Auto", companyId: ohio, trigger: { type: "manual" }, actions: [{ type: "analyze_performance", params: { days: 7, autoApply: { pause: true, budgetDecrease: true } } }] });
    expect(edited.allowsSpendChanges).toBe(false);
  });

  it("never auto-applies a 'decrease' that would raise the live Meta budget", async () => {
    await seedPerformance();
    meta.state.budgets.set("c3", "4000"); // someone lowered it in Meta since the last sync (local mirror says 6000)
    const wf = await createWorkflow(owner, { name: "Auto", companyId: ohio, trigger: { type: "manual" }, actions: [{ type: "analyze_performance", params: { days: 14, autoApply: { pause: false, budgetDecrease: true } } }] });
    await setSpendChanges(owner, wf.id, { enabled: true, acknowledge: true });
    await runWorkflowNow(owner, wf.id);
    await drain();
    const failed = await listRecommendations(owner, { status: "failed" });
    expect(failed.map((r) => r.r.kind)).toEqual(["budget_decrease"]);
    expect(failed[0]!.r.resultMessage).toMatch(/live Meta budget/);
    expect(meta.posts().some((p) => p.path === "c3")).toBe(false);
  });
});
