import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addMember, bootstrapOrg, freshDb } from "./helpers";
import { createFakeMeta } from "./fake-meta";
import type { Db } from "@/server/db/client";
import type { AuthContext } from "@/server/auth/context";
import { resetEnvCache } from "@/server/config/env";
import { setMetaFetch } from "@/server/modules/meta/client";
import { connectSystemUserToken, disconnect, handleOAuthCallback, listConnections, startOAuth } from "@/server/modules/meta/connections";
import { discoverAssets, linkAsset, listAdAccounts, listPagesAndInstagram } from "@/server/modules/meta/assets";
import { syncAdAccount } from "@/server/modules/meta/sync";
import { createAd, createAdSet, createCampaign, getAdPreview, runMetaAction } from "@/server/modules/meta/operations";
import { exportCampaignsCsv, listAdSets, listAds, listCampaigns } from "@/server/modules/meta/queries";
import { getOverview, getCompanyDashboard } from "@/server/modules/dashboard/service";
import { createCompany } from "@/server/modules/companies/service";
import { getSystemRoleId } from "@/server/modules/rbac/sync";
import { assignCompany } from "@/server/modules/members/service";
import { campaigns, metaAdAccounts, metaConnections, secretVault } from "@/server/db/schema";
import { withOrgScope } from "@/server/security/vault";

let db: Db;
let meta: ReturnType<typeof createFakeMeta>;
let owner: AuthContext;

beforeEach(async () => {
  process.env.META_APP_ID = "1234567890";
  process.env.META_APP_SECRET = "test-app-secret";
  resetEnvCache();
  db = await freshDb();
  meta = createFakeMeta();
  setMetaFetch(meta.fetchImpl);
  ({ owner } = await bootstrapOrg());
});

const fresh = (c: AuthContext): AuthContext => ({ ...c, access: undefined });

async function connectViaOAuth() {
  const { url } = await startOAuth(owner);
  const state = new URL(url).searchParams.get("state")!;
  return handleOAuthCallback(owner, { code: "good-code", state });
}

/** Company "Ohio" with ad account act_1110001111 + page 900 recorded → auto-linked on discovery; synced. */
async function setupLinkedAccount() {
  const ohio = await createCompany(owner, { name: "Homecare Ohio", metaAdAccountId: "act_1110001111", facebookPageId: "9000000001" });
  const conn = await connectViaOAuth();
  const discovered = await discoverAssets(owner, conn.id);
  const [acct] = await db.select().from(metaAdAccounts).where(eq(metaAdAccounts.actId, "act_1110001111"));
  await syncAdAccount(owner, acct!.id);
  return { ohio, conn, discovered, acct: acct! };
}

describe("Meta OAuth & connections", () => {
  it("builds the dialog URL with state and the configured version/scopes", async () => {
    const { url } = await startOAuth(owner);
    const u = new URL(url);
    expect(u.host).toBe("www.facebook.com");
    expect(u.pathname).toBe("/v26.0/dialog/oauth");
    expect(u.searchParams.get("client_id")).toBe("1234567890");
    expect(u.searchParams.get("scope")).toContain("ads_management");
    expect(u.searchParams.get("state")!.length).toBeGreaterThan(30);
  });

  it("rejects unknown or reused state, then stores an encrypted long-lived token", async () => {
    await expect(handleOAuthCallback(owner, { code: "good-code", state: "x".repeat(40) })).rejects.toMatchObject({ code: "bad_request" });
    const { url } = await startOAuth(owner);
    const state = new URL(url).searchParams.get("state")!;
    const conn = await handleOAuthCallback(owner, { code: "good-code", state });
    expect(conn.status).toBe("active");
    expect(conn.tokenHint).toBe("••••zz99");
    expect(JSON.stringify(conn)).not.toContain("LONG_LIVED_TOKEN");
    expect(conn.missingScopes).toEqual([]);
    const [row] = await db.select().from(metaConnections);
    expect(JSON.stringify(row)).not.toContain("LONG_LIVED");
    const vault = await withOrgScope(owner.organizationId, (tx) => tx.select().from(secretVault));
    expect(vault.map((v) => v.ownerId)).toEqual([row!.id]);
    expect(vault[0]!.ciphertext).not.toContain("LONG_LIVED");
    expect(row!.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 86400_000);
    await expect(handleOAuthCallback(owner, { code: "good-code", state })).rejects.toMatchObject({ code: "bad_request" });
  });

  it("state is bound to the user that started the flow", async () => {
    const admin = await addMember(db, owner, "admin@example.test", "admin");
    const { url } = await startOAuth(owner);
    const state = new URL(url).searchParams.get("state")!;
    await expect(handleOAuthCallback(admin, { code: "good-code", state })).rejects.toMatchObject({ code: "bad_request" });
  });

  it("accepts a system user token, validated with Meta", async () => {
    const conn = await connectSystemUserToken(owner, { accessToken: "EAAB_system_user_token_abcd" });
    expect(conn.connectionType).toBe("system_user");
    expect(conn.tokenExpiresAt).toBeNull();
    expect(meta.calls.some((c) => c.path === "debug_token")).toBe(true);
  });

  it("never sends the token in URLs and signs requests with appsecret_proof", async () => {
    await connectViaOAuth();
    const userCalls = meta.calls.filter((c) => c.path === "me");
    expect(userCalls.length).toBeGreaterThan(0);
    for (const c of userCalls) {
      expect(c.url).not.toContain("LONG_LIVED_TOKEN");
      expect(c.headers.Authorization).toBe("Bearer LONG_LIVED_TOKEN_zz99");
      expect(c.params.appsecret_proof).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("requires meta.connect", async () => {
    const viewer = await addMember(db, owner, "v@example.test", "viewer");
    await expect(startOAuth(viewer)).rejects.toMatchObject({ code: "forbidden" });
    await expect(connectSystemUserToken(viewer, { accessToken: "EAAB_system_user_token_abcd" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("disconnect revokes and destroys the token but keeps synced history", async () => {
    const { conn } = await setupLinkedAccount();
    await disconnect(owner, conn.id);
    const [c] = await listConnections(owner);
    expect(c!.status).toBe("revoked");
    expect(c!.tokenHint).toBeNull();
    expect(meta.calls.some((x) => x.method === "DELETE" && x.path === "me/permissions")).toBe(true);
    expect((await db.select().from(campaigns)).length).toBe(1);
  });
});

describe("asset discovery, linking & sync", () => {
  it("discovers assets and auto-links them to companies by recorded Meta ids", async () => {
    const { ohio, discovered } = await setupLinkedAccount();
    expect(discovered).toMatchObject({ adAccounts: 2, pages: 1, instagramAccounts: 1, businesses: 1 });
    const accts = await listAdAccounts(owner);
    expect(accts.find((a) => a.actId === "act_1110001111")!.companyId).toBe(ohio.id);
    expect(accts.find((a) => a.actId === "act_2220002222")!.companyId).toBeNull();
    const { pages, instagramAccounts } = await listPagesAndInstagram(owner);
    expect(pages[0]!.companyId).toBe(ohio.id);
    expect(instagramAccounts[0]!.username).toBe("ohio_care");
  });

  it("mirrors campaigns, ad sets, ads and daily insights; dashboards show real metrics", async () => {
    const { ohio, acct } = await setupLinkedAccount();
    const list = await listCampaigns(owner);
    expect(list).toHaveLength(1);
    const c = list[0]!;
    expect(c).toMatchObject({ name: "Leads Q4", dailyBudget: 5000, companyName: "Homecare Ohio" });
    expect(c.perf).toMatchObject({ spend: 100, impressions: 10000, clicks: 200, leads: 10 });
    expect(c.ctr).toBeCloseTo(2);
    expect(c.cpl).toBeCloseTo(10);
    expect(await listAdSets(owner, acct.id)).toHaveLength(1);
    expect((await listAds(owner, acct.id))[0]!.metaCreativeId).toBe("cr1");

    const overview = await getOverview(owner);
    expect(overview.metrics.totalSpend).toEqual({ value: 100, available: true, currency: "USD" });
    expect(overview.metrics.leads).toEqual({ value: 10, available: true });
    expect(overview.metrics.costPerLead).toMatchObject({ value: 10, available: true });
    expect(overview.metrics.activeCampaigns).toEqual({ value: 1, available: true });
    expect(overview.trend).toHaveLength(2);
    const dash = await getCompanyDashboard(owner, ohio.id);
    expect(dash.metrics.impressions).toEqual({ value: 10000, available: true });
  });

  it("linking an ad account to another company re-scopes its mirrored data", async () => {
    const { acct } = await setupLinkedAccount();
    const texas = await createCompany(owner, { name: "Homecare Texas" });
    await linkAsset(owner, { assetType: "ad_account", assetId: acct.id, companyId: texas.id });
    const [c] = await db.select().from(campaigns);
    expect(c!.companyId).toBe(texas.id);
  });
});

describe("tenant isolation for Meta data", () => {
  it("members only see ad accounts and campaigns of their companies", async () => {
    const { acct } = await setupLinkedAccount();
    const texas = await createCompany(owner, { name: "Homecare Texas" });
    const tx = await addMember(db, owner, "tx@example.test", "marketing_manager", [{ companyId: texas.id }]);
    expect(await listAdAccounts(tx)).toHaveLength(0);
    expect(await listCampaigns(tx)).toHaveLength(0);
    await expect(syncAdAccount(tx, acct.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(listAds(tx, acct.id)).rejects.toMatchObject({ code: "not_found" });
    const overview = await getOverview(tx);
    expect(overview.metrics.totalSpend.available).toBe(false);
  });
});

describe("publishing safety", () => {
  it("creates campaigns PAUSED and sends ad set budget sharing flag (v24+)", async () => {
    const { acct } = await setupLinkedAccount();
    await createCampaign(owner, { adAccountId: acct.id, name: "New Leads", objective: "OUTCOME_LEADS", specialAdCategories: [], budgetMode: "adset" });
    const post = meta.posts().find((c) => c.path === "act_1110001111/campaigns")!;
    expect(post.params.status).toBe("PAUSED");
    expect(post.params.is_adset_budget_sharing_enabled).toBe("false");
    expect(post.params.special_ad_categories).toBe("[]");
    expect(post.params.daily_budget).toBeUndefined();
  });

  it("creates ad sets and ads PAUSED; enforces Special Ad Category targeting limits", async () => {
    const { acct } = await setupLinkedAccount();
    const camp = await createCampaign(owner, { adAccountId: acct.id, name: "Jobs", objective: "OUTCOME_LEADS", specialAdCategories: ["EMPLOYMENT"], budgetMode: "adset" });
    const campaignId = (camp as { id: string }).id;
    const [page] = (await listPagesAndInstagram(owner)).pages;
    await expect(
      createAdSet(owner, { campaignId, name: "x", dailyBudget: 2000, optimizationGoal: "LEAD_GENERATION", pageId: page!.id, targeting: { countries: ["US"], genders: [2] } }),
    ).rejects.toMatchObject({ code: "bad_request" });
    const adset = (await createAdSet(owner, { campaignId, name: "US all", dailyBudget: 2000, optimizationGoal: "LEAD_GENERATION", destinationType: "ON_AD", pageId: page!.id, targeting: { countries: ["US"] } })) as { id: string };
    const adsetPost = meta.posts().find((c) => c.path === "act_1110001111/adsets")!;
    expect(adsetPost.params.status).toBe("PAUSED");
    expect(JSON.parse(adsetPost.params.promoted_object!)).toEqual({ page_id: "9000000001" });
    expect(JSON.parse(adsetPost.params.targeting!).targeting_automation).toEqual({ advantage_audience: 0 });

    const png = new File([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], "a.png", { type: "image/png" });
    await createAd(owner, { adSetId: adset.id, name: "Ad 1", pageId: page!.id, primaryText: "Care at home", headline: "Get support", link: "https://example.com/care", cta: "LEARN_MORE", urlTags: "utm_source=facebook&utm_medium=paid" }, png);
    const adPost = meta.posts().find((c) => c.path === "act_1110001111/ads")!;
    expect(adPost.params.status).toBe("PAUSED");
    const creativePost = meta.posts().find((c) => c.path === "act_1110001111/adcreatives")!;
    expect(JSON.parse(creativePost.params.object_story_spec!).link_data.image_hash).toBe("imghash1");
    expect(creativePost.params.url_tags).toBe("utm_source=facebook&utm_medium=paid");
  });

  it("activation requires a one-time confirmation bound to the exact change", async () => {
    const { acct } = await setupLinkedAccount();
    const [c] = await listCampaigns(owner);
    await runMetaAction(owner, { action: "set_status", level: "campaign", id: c!.id, status: "PAUSED" });
    expect(meta.posts().filter((p) => p.path === "c1")).toHaveLength(1); // pause: no confirmation needed

    const before = meta.posts().length;
    const first = await runMetaAction(owner, { action: "set_status", level: "campaign", id: c!.id, status: "ACTIVE" });
    expect(first.status).toBe("confirmation_required");
    expect(meta.posts().length).toBe(before); // nothing sent to Meta yet
    const token = (first as { confirmationToken: string }).confirmationToken;
    expect((first as { summary: { warning: string } }).summary.warning).toMatch(/spend/i);

    // Token can't be used for a different change…
    await expect(runMetaAction(owner, { action: "update_budget", level: "campaign", id: c!.id, dailyBudget: 999999, confirmationToken: token })).rejects.toMatchObject({ code: "conflict" });
    // …or by another user.
    const admin = await addMember(db, owner, "a2@example.test", "admin");
    await expect(runMetaAction(admin, { action: "set_status", level: "campaign", id: c!.id, status: "ACTIVE", confirmationToken: token })).rejects.toMatchObject({ code: "conflict" });

    const done = await runMetaAction(owner, { action: "set_status", level: "campaign", id: c!.id, status: "ACTIVE", confirmationToken: token });
    expect(done.status).toBe("done");
    expect(meta.posts().filter((p) => p.path === "c1").at(-1)!.params.status).toBe("ACTIVE");
    await expect(runMetaAction(owner, { action: "set_status", level: "campaign", id: c!.id, status: "ACTIVE", confirmationToken: token })).rejects.toMatchObject({ code: "conflict" });
    expect(acct.id).toBeTruthy();
  });

  it("budget changes need budgets.manage and confirmation; activation needs campaigns.publish", async () => {
    const { ohio } = await setupLinkedAccount();
    const [c] = await listCampaigns(owner);
    const creative = await addMember(db, owner, "cm@example.test", "creative_manager", [{ companyId: ohio.id }]);
    await expect(runMetaAction(creative, { action: "set_status", level: "campaign", id: c!.id, status: "ACTIVE" })).rejects.toMatchObject({ code: "forbidden" });
    const advertiser = await addMember(db, owner, "ad@example.test", "advertiser", [{ companyId: ohio.id }]);
    await expect(runMetaAction(advertiser, { action: "update_budget", level: "campaign", id: c!.id, dailyBudget: 9000 })).rejects.toMatchObject({ code: "forbidden" });
    const r = await runMetaAction(fresh(advertiser), { action: "set_status", level: "campaign", id: c!.id, status: "ACTIVE" });
    expect(r.status).toBe("confirmation_required");
  });

  it("duplicates campaigns as PAUSED deep copies", async () => {
    await setupLinkedAccount();
    const [c] = await listCampaigns(owner);
    await runMetaAction(owner, { action: "duplicate", level: "campaign", id: c!.id });
    const copy = meta.posts().find((p) => p.path === "c1/copies")!;
    expect(copy.params).toMatchObject({ status_option: "PAUSED", deep_copy: "true" });
  });
});

describe("errors, previews & export", () => {
  it("expired tokens mark the connection and ask for reauthorization", async () => {
    const { acct } = await setupLinkedAccount();
    meta.state.tokenError = true;
    await expect(syncAdAccount(owner, acct.id)).rejects.toMatchObject({ code: "reauthorization_required" });
    const [c] = await listConnections(owner);
    expect(c!.status).toBe("expired");
    await expect(syncAdAccount(owner, acct.id)).rejects.toMatchObject({ code: "reauthorization_required" });
  });

  it("returns only https facebook.com preview iframes", async () => {
    const { acct } = await setupLinkedAccount();
    const [ad] = await listAds(owner, acct.id);
    const p = await getAdPreview(owner, ad!.id, "MOBILE_FEED_STANDARD");
    expect(p.src).toBe("https://www.facebook.com/ads/api/preview_iframe.php?d=abc&t=1");
    meta.state.previewBody = '<iframe src="https://evil.example/x"></iframe>';
    await expect(getAdPreview(owner, ad!.id, "MOBILE_FEED_STANDARD")).rejects.toMatchObject({ code: "upstream_error" });
    await expect(getAdPreview(owner, ad!.id, "NOT_A_FORMAT")).rejects.toMatchObject({ code: "bad_request" });
  });

  it("exports CSV safely and requires data.export", async () => {
    const { ohio } = await setupLinkedAccount();
    await db.update(campaigns).set({ name: "=HYPERLINK(\"http://x\")" });
    const csv = await exportCampaignsCsv(owner, {});
    expect(csv.split("\r\n")[0]).toContain("Campaign ID");
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    const approver = await addMember(db, owner, "ap@example.test", "approver", [{ companyId: ohio.id }]);
    await expect(exportCampaignsCsv(approver, {})).rejects.toMatchObject({ code: "forbidden" });
  });

  it("company-scoped roles grant Meta access only inside that company", async () => {
    const { ohio, acct } = await setupLinkedAccount();
    const m = await addMember(db, owner, "scoped@example.test", "viewer", [{ companyId: ohio.id }]);
    await assignCompany(owner, { userId: m.userId, companyId: ohio.id, roleIds: [await getSystemRoleId(db, owner.organizationId, "advertiser")] });
    const r = await runMetaAction(fresh(m), { action: "set_status", level: "campaign", id: (await listCampaigns(owner))[0]!.id, status: "PAUSED" });
    expect(r.status).toBe("done");
    expect(acct.id).toBeTruthy();
  });
});
