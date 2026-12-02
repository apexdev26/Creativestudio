/**
 * LOCAL UI CHECK ONLY. Seeds an isolated PGlite database (PGLITE_DIR must point to a throwaway dir,
 * e.g. ./.data/e2e) with an org, companies and a *fake* Meta connection + mirrored campaign data so the
 * Meta screens can be inspected without real Meta credentials. The fake token cannot call Meta.
 * Refuses to run against DATABASE_URL or the default dev database.
 */
import "./load-env";
import { closeDb, getDb } from "@/server/db/client";
import { env } from "@/server/config/env";
import { setupOrganization } from "@/server/modules/auth/service";
import sharp from "sharp";
import { createCompany, listCompanyOptions, upsertBrand } from "@/server/modules/companies/service";
import { putSecret } from "@/server/security/vault";
import { upsertProvider } from "@/server/modules/ai/config";
import { storeMedia } from "@/server/modules/media/service";
import { renderToSize } from "@/server/modules/creatives/imaging";
import { contentOf, createVersion } from "@/server/modules/creatives/shared";
import { decide, submitForApproval } from "@/server/modules/approvals/service";
import { adSets, ads, campaigns, creativeRequestCompanies, insightBreakdowns, creativeRequests, creativeVariations, facebookPages, metaAdAccounts, metaConnections, reportingSnapshots } from "@/server/db/schema";

async function main() {
  const e = env();
  if (e.DATABASE_URL || !/e2e/.test(e.PGLITE_DIR)) throw new Error("Set PGLITE_DIR to a throwaway e2e directory and leave DATABASE_URL empty");
  const password = process.env.E2E_PASSWORD;
  if (!password) throw new Error("Set E2E_PASSWORD");
  const { user } = await setupOrganization({ organizationName: "E2E Agency", name: "E2E Owner", email: "owner@e2e.test", password }, {});
  const owner = { userId: user.id, organizationId: user.organizationId, email: user.email, name: user.name };
  const ohio = await createCompany(owner, { name: "E2E Homecare Ohio", metaAdAccountId: "act_1110001111" });
  await createCompany(owner, { name: "E2E Homecare Texas" });
  const db = await getDb();
  const org = owner.organizationId;
  const [conn] = await db
    .insert(metaConnections)
    .values({ organizationId: org, connectedBy: owner.userId, connectionType: "system_user", metaUserId: "100200300", metaUserName: "E2E System User (fake)", tokenLast4: "LID0", scopes: ["ads_management", "ads_read", "business_management", "pages_show_list", "pages_read_engagement", "pages_manage_ads", "instagram_basic"], lastSyncedAt: new Date() })
    .returning();
  await putSecret({ organizationId: org, ownerType: "meta_connection", ownerId: conn!.id }, "FAKE-TOKEN-NOT-VALID");
  const [acct] = await db
    .insert(metaAdAccounts)
    .values({ organizationId: org, connectionId: conn!.id, companyId: ohio.id, actId: "act_1110001111", name: "Ohio Ads (fake)", currency: "USD", accountStatus: 1, amountSpent: 1234500, lastSyncedAt: new Date() })
    .returning();
  await db.insert(metaAdAccounts).values({ organizationId: org, connectionId: conn!.id, actId: "act_2220002222", name: "Unlinked Ads (fake)", currency: "USD", accountStatus: 1 });
  await db.insert(facebookPages).values({ organizationId: org, connectionId: conn!.id, companyId: ohio.id, pageId: "9000000001", name: "Ohio Care Page (fake)" });
  const now = new Date();
  const [c1] = await db.insert(campaigns).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, metaCampaignId: "120000000001", name: "Caregiver Leads – Q4", objective: "OUTCOME_LEADS", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 5000, metaCreatedTime: new Date("2026-10-01"), lastSyncedAt: now }).returning();
  const [c2] = await db.insert(campaigns).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, metaCampaignId: "120000000002", name: "Brand Awareness – Columbus", objective: "OUTCOME_AWARENESS", status: "PAUSED", effectiveStatus: "PAUSED", metaCreatedTime: new Date("2026-11-01"), lastSyncedAt: now }).returning();
  const [s1] = await db.insert(adSets).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, campaignId: c1!.id, metaCampaignId: c1!.metaCampaignId, metaAdSetId: "120000000101", name: "Ohio 25–65", status: "ACTIVE", effectiveStatus: "ACTIVE", optimizationGoal: "LEAD_GENERATION", targeting: { geo_locations: { countries: ["US"] }, age_min: 25, age_max: 65 }, lastSyncedAt: now }).returning();
  await db.insert(adSets).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, campaignId: c2!.id, metaCampaignId: c2!.metaCampaignId, metaAdSetId: "120000000102", name: "Columbus metro", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudget: 2500, optimizationGoal: "REACH", lastSyncedAt: now });
  await db.insert(ads).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, adSetId: s1!.id, metaAdSetId: s1!.metaAdSetId, metaAdId: "120000000201", metaCreativeId: "120000000301", name: "Family caregiver – image A", status: "ACTIVE", effectiveStatus: "ACTIVE", lastSyncedAt: now });
  const [c3] = await db.insert(campaigns).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, metaCampaignId: "120000000003", name: "Spring Promo (fake)", objective: "OUTCOME_LEADS", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 3000, lastSyncedAt: now }).returning();
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
    await db.insert(reportingSnapshots).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, level: "campaign", entityMetaId: c3!.metaCampaignId, day, metrics: { spend: 22, impressions: 2100, reach: 1500, clicks: 30, linkClicks: 20, leads: 0, conversions: 0, videoViews: 0 } });
  }
  for (let i = 29; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
    const spend = 35 + ((i * 7) % 20);
    const metrics = { spend, impressions: spend * 95, reach: spend * 70, clicks: Math.round(spend * 1.9), linkClicks: Math.round(spend * 1.5), leads: Math.round(spend / 9), conversions: 0, videoViews: 0 };
    await db.insert(reportingSnapshots).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, level: "account", entityMetaId: acct!.actId, day, metrics });
    await db.insert(reportingSnapshots).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, level: "campaign", entityMetaId: c1!.metaCampaignId, day, metrics });
    await db.insert(reportingSnapshots).values({ organizationId: org, companyId: ohio.id, adAccountId: acct!.id, level: "ad", entityMetaId: "120000000201", day, metrics: { ...metrics, engagement: Math.round(spend * 2) } });
    await db.insert(insightBreakdowns).values([
      { organizationId: org, companyId: ohio.id, adAccountId: acct!.id, campaignMetaId: c1!.metaCampaignId, day, platform: "facebook", position: "feed", metrics: { ...metrics, spend: spend * 0.6, leads: Math.round(metrics.leads * 0.6), impressions: Math.round(metrics.impressions * 0.6) } },
      { organizationId: org, companyId: ohio.id, adAccountId: acct!.id, campaignMetaId: c1!.metaCampaignId, day, platform: "instagram", position: "story", metrics: { ...metrics, spend: spend * 0.4, leads: Math.round(metrics.leads * 0.4), impressions: Math.round(metrics.impressions * 0.4) } },
    ]);
  }
  // ── Creative Studio: a fake, completed request with locally rendered images (no AI calls) ──
  await upsertBrand(owner, ohio.id, { primaryColor: "#1d4ed8", secondaryColor: "#f59e0b", toneOfVoice: "Warm, reassuring", disclaimers: "Eligibility requirements apply. (E2E fake)" });
  // Placeholder provider so the seeded creatives have provider/model labels. It is created DISABLED so the
  // fake key is never sent to the real OpenAI API: generation in this copy reports "not connected" instead.
  // To try real generation, enter a real key in AI Integrations and switch it on.
  await upsertProvider(owner, { providerKey: "openai", apiKey: "sk-FAKE-E2E-KEY-NOT-VALID", isEnabled: false, isDefault: true, defaultModels: { text: "gpt-fake-text", image: "gpt-fake-image", analysis: "gpt-fake-text" } });
  const texas = (await listCompanyOptions(owner)).find((c) => c.name === "E2E Homecare Texas")!;
  const sizes = [
    { key: "1080x1080", width: 1080, height: 1080 },
    { key: "1080x1350", width: 1080, height: 1350 },
  ];
  const [req] = await db
    .insert(creativeRequests)
    .values({
      organizationId: org,
      title: "[E2E fake] Caregiver lead-gen creatives",
      prompt: "Create professional lead-generation creatives for family caregivers. (Seeded fake data — no AI was called.)",
      options: { creativeType: "static_image", styles: ["Professional", "Trustworthy"], sizes, variations: 2, quality: "medium", useBrandGuidelines: true, overlayLogo: false, textInImage: "none", autoCompliance: false, submitForApproval: false },
      textProviderKey: "openai",
      textModel: "gpt-fake-text",
      imageProviderKey: "openai",
      imageModel: "gpt-fake-image",
      createdBy: owner.userId,
      notifiedAt: new Date(),
    })
    .returning();
  for (const [ci, company] of [ohio, texas].entries()) {
    const [rc] = await db.insert(creativeRequestCompanies).values({ organizationId: org, requestId: req!.id, companyId: company.id, status: "completed", adaptedPrompt: `Brief adapted for ${company.name} (fake)` }).returning();
    for (let i = 1; i <= 2; i++) {
      const [v] = await db
        .insert(creativeVariations)
        .values({ organizationId: org, companyId: company.id, requestId: req!.id, requestCompanyId: rc!.id, variationNo: i, creativeType: "static_image", title: `${company.name} — concept ${i} (fake)`, headline: `Care for your family at home`, primaryText: `Fake seeded copy for ${company.name}. Eligibility requirements apply.`, description: "Learn more", cta: "LEARN_MORE", destinationUrl: "https://example.com", imagePrompt: "Fake image prompt", generationStatus: "completed", textProviderKey: "openai", textModel: "gpt-fake-text", imageProviderKey: "openai", imageModel: "gpt-fake-image", createdBy: owner.userId })
        .returning();
      const colors = ["#1d4ed8", "#0f766e", "#b45309", "#7c3aed"];
      const base = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: colors[(ci * 2 + i - 1) % colors.length]! } }).png().toBuffer();
      const assets = [];
      for (const s of sizes) {
        const buf = await renderToSize(base, s.width, s.height, null);
        const m = await storeMedia({ organizationId: org, companyId: company.id, buf, mimeType: "image/jpeg", kind: "image", source: "ai_generated", filename: `e2e-fake-${ci}-${i}-${s.key}.jpg`, width: s.width, height: s.height, tags: ["ai", "e2e-fake", s.key], title: v!.title, uploadedBy: owner.userId });
        assets.push({ mediaId: m.id, role: "primary", sizeKey: s.key, width: s.width, height: s.height });
      }
      await createVersion(db, v!, { content: contentOf(v!), assets, changeNote: "Generated (fake seed)", createdBy: owner.userId });
      // Pending fake review whose due date has already passed (exercises the overdue display/escalation).
      if (ci === 0 && i === 1) await submitForApproval(owner, v!.id, { approverIds: [owner.userId], message: "Fake seeded review request", dueAt: new Date(Date.now() - 3600_000).toISOString() });
      if (ci === 0 && i === 2) {
        await submitForApproval(owner, v!.id, { approverIds: [owner.userId] });
        await decide(owner, v!.id, { decision: "approved", versionNo: 1, feedback: "Fake seeded approval" });
      }
    }
  }
  console.log("✔ e2e seed complete");
  await closeDb();
}

main().catch((err) => {
  console.error("✖", err instanceof Error ? err.message : err);
  process.exit(1);
});
