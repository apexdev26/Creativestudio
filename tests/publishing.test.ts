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
import { createCompany } from "@/server/modules/companies/service";
import { uploadMedia, listMedia } from "@/server/modules/media/service";
import { createVersion, contentOf } from "@/server/modules/creatives/shared";
import { updateCreative } from "@/server/modules/creatives/variations";
import {
  createDraft,
  getDraft,
  listReadyCreatives,
  previewDraft,
  publishDraft,
  saveTrackingTemplate,
  updateDraft,
  validateDraft,
} from "@/server/modules/publishing/service";
import { adCreatives, adDrafts, campaigns, creativeVariations, metaAdAccounts } from "@/server/db/schema";

let db: Db;
let meta: ReturnType<typeof createFakeMeta>;
let owner: AuthContext;
let ohio: string;
let acctId: string;

async function png(w: number, h: number) {
  return sharp({ create: { width: w, height: h, channels: 3, background: "#2255aa" } }).png().toBuffer();
}

/** An approved creative (v1) with a 1080x1350 feed image and a 1080x1920 vertical image. */
async function approvedCreative(companyId = ohio, approve = true) {
  const feed = await uploadMedia(owner, { companyId }, new File([new Uint8Array(await png(1080, 1350))], "feed.png", { type: "image/png" }));
  const story = await uploadMedia(owner, { companyId }, new File([new Uint8Array(await png(1080, 1920))], "story.png", { type: "image/png" }));
  const [v] = await db
    .insert(creativeVariations)
    .values({ organizationId: owner.organizationId, companyId, creativeType: "static_image", title: "Caregiver ad", headline: "Care at home", primaryText: "Support for family caregivers in Ohio.", description: "Learn more", cta: "LEARN_MORE", destinationUrl: "https://ohio.example.com/care", generationStatus: "completed", createdBy: owner.userId })
    .returning();
  const { variation } = await createVersion(db, v!, {
    content: contentOf(v!),
    assets: [
      { mediaId: feed.id, role: "primary", sizeKey: "1080x1350", width: 1080, height: 1350 },
      { mediaId: story.id, role: "primary", sizeKey: "1080x1920", width: 1080, height: 1920 },
    ],
    changeNote: "Generated",
    createdBy: owner.userId,
  });
  if (approve) await db.update(creativeVariations).set({ approvalStatus: "approved", approvedVersionNo: 1, approvedAt: new Date(), approvedBy: owner.userId }).where(eq(creativeVariations.id, variation.id));
  return { id: variation.id, feed: feed.id, story: story.id };
}

const newCampaign = { name: "Caregiver Leads", objective: "OUTCOME_LEADS", specialAdCategories: [], budgetMode: "adset", adsetBudgetSharing: false };
const newAdSet = { name: "Ohio adults", dailyBudget: 2500, optimizationGoal: "LINK_CLICKS", billingEvent: "IMPRESSIONS", destinationType: "WEBSITE", targeting: { countries: ["US"], ageMin: 25, ageMax: 65, genders: [], interestIds: [], placements: "automatic", advantageAudience: false } };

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
  const [acct] = await db.select().from(metaAdAccounts).where(eq(metaAdAccounts.actId, "act_1110001111"));
  acctId = acct!.id;
  await syncAdAccount(owner, acctId);
});

describe("drafts from approved creatives", () => {
  it("only accepts approved creatives and prefills account, page, images and tracking", async () => {
    const unapproved = await approvedCreative(ohio, false);
    await expect(createDraft(owner, { creativeId: unapproved.id })).rejects.toMatchObject({ code: "conflict" });
    await saveTrackingTemplate(owner, { name: "Standard UTM", companyId: ohio, isDefault: true, params: [{ key: "utm_source", value: "{{site_source_name}}" }, { key: "utm_campaign", value: "{{campaign.name}}" }] });
    const c = await approvedCreative();
    const d = await createDraft(owner, { creativeId: c.id });
    expect(d).toMatchObject({ adAccountId: acctId, creativeVersionNo: 1, status: "draft" });
    expect(d.pageId).toBeTruthy();
    expect(d.ad).toMatchObject({ feedMediaId: c.feed, storyMediaId: c.story, headline: "Care at home", link: "https://ohio.example.com/care", urlTags: "utm_source={{site_source_name}}&utm_campaign={{campaign.name}}" });
    expect((await listReadyCreatives(owner)).map((r) => r.id)).toEqual([c.id]);
    const full = await getDraft(owner, d.id);
    expect(full.options.campaigns.map((x) => x.name)).toEqual(["Leads Q4"]);
  });

  it("validates before publishing: missing campaign, budgets, copy changes, permissions", async () => {
    const c = await approvedCreative();
    const d = await createDraft(owner, { creativeId: c.id });
    let v = await validateDraft(owner, d.id);
    expect(v.ok).toBe(false);
    expect(v.issues.find((i) => i.field === "campaignId")?.level).toBe("error");
    await updateDraft(owner, d.id, { campaignMode: "new", newCampaign, adSetMode: "new", newAdSet: { ...newAdSet, dailyBudget: undefined }, ad: { headline: "A different headline" } });
    v = await validateDraft(owner, d.id);
    expect(v.issues.filter((i) => i.level === "error").map((i) => i.field)).toEqual(["newAdSet"]);
    expect(v.issues.some((i) => i.field === "ad" && i.level === "warning")).toBe(true);
    await updateDraft(owner, d.id, { newAdSet, ad: { headline: "Care at home" } });
    expect((await validateDraft(owner, d.id)).ok).toBe(true);
    // An advertiser can create campaigns but not set budgets.
    const adv = await addMember(db, owner, "adv@example.test", "advertiser", [{ companyId: ohio }]);
    expect((await validateDraft(adv, d.id)).issues.some((i) => i.level === "error" && /Manage budgets/.test(i.message))).toBe(true);
    // Images must come from the approved version; ad accounts from the creative's company.
    await expect(updateDraft(owner, d.id, { ad: { feedMediaId: d.creativeVariationId } })).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("publishing", () => {
  async function readyDraft() {
    const c = await approvedCreative();
    const d = await createDraft(owner, { creativeId: c.id });
    await updateDraft(owner, d.id, { campaignMode: "new", newCampaign, adSetMode: "new", newAdSet, ad: { urlTags: "utm_source=facebook&utm_medium=paid" } });
    return { c, d };
  }

  it("requires explicit confirmation, then creates everything PAUSED and records Meta IDs", async () => {
    const { c, d } = await readyDraft();
    const before = meta.posts().length;
    const first = await publishDraft(owner, d.id, {});
    expect(first.status).toBe("confirmation_required");
    const summary = (first as { summary: { steps: string[]; note: string } }).summary;
    expect(summary.steps[0]).toMatch(/Create campaign “Caregiver Leads”.*PAUSED/);
    expect(summary.steps.at(-1)).toMatch(/PAUSED/);
    expect(meta.posts().length).toBe(before); // nothing sent to Meta yet
    const token = (first as { confirmationToken: string }).confirmationToken;

    const done = await publishDraft(owner, d.id, { confirmationToken: token });
    expect(done.status).toBe("published");
    const posts = meta.posts().slice(before);
    const byPath = (p: string) => posts.filter((x) => x.path === `act_1110001111/${p}`);
    expect(byPath("campaigns")[0]!.params.status).toBe("PAUSED");
    expect(byPath("adsets")[0]!.params.status).toBe("PAUSED");
    expect(byPath("adimages")).toHaveLength(2);
    const creative = byPath("adcreatives")[0]!.params;
    expect(creative.url_tags).toBe("utm_source=facebook&utm_medium=paid");
    const feedSpec = JSON.parse(creative.asset_feed_spec!);
    expect(feedSpec.asset_customization_rules).toHaveLength(2);
    expect(feedSpec.images.map((i: { adlabels: { name: string }[] }) => i.adlabels[0]!.name)).toEqual(["apex_feed", "apex_vertical"]);
    expect(JSON.parse(creative.object_story_spec!).page_id).toBe("9000000001");
    expect(byPath("ads")[0]!.params).toMatchObject({ status: "PAUSED" });
    expect(posts.some((p) => p.params.status === "ACTIVE")).toBe(false);

    const [row] = await db.select().from(adDrafts).where(eq(adDrafts.id, d.id));
    expect(row).toMatchObject({ status: "published", progress: { metaAdId: "a_new", metaCreativeId: "cr_new" } });
    const [ac] = await db.select().from(adCreatives).where(eq(adCreatives.metaCreativeId, "cr_new"));
    expect(ac).toMatchObject({ creativeVariationId: c.id, creativeVersionNo: 1 });
    expect((await listMedia(owner, { status: "published" })).total).toBe(2);
    expect((await listReadyCreatives(owner))[0]!.publishedAds).toBe(1);
    // Tokens are single use and drafts publish once.
    await expect(publishDraft(owner, d.id, { confirmationToken: token })).rejects.toMatchObject({ code: "conflict" });
  });

  it("invalidates the confirmation when the draft changes after review", async () => {
    const { d } = await readyDraft();
    const first = (await publishDraft(owner, d.id, {})) as { confirmationToken: string };
    await updateDraft(owner, d.id, { ad: { headline: "Changed after review" } });
    await expect(publishDraft(owner, d.id, { confirmationToken: first.confirmationToken })).rejects.toMatchObject({ code: "conflict" });
  });

  it("resumes after a partial failure without creating a second campaign", async () => {
    const { d } = await readyDraft();
    meta.state.failCreatives = 1;
    const t1 = (await publishDraft(owner, d.id, {})) as { confirmationToken: string };
    await expect(publishDraft(owner, d.id, { confirmationToken: t1.confirmationToken })).rejects.toMatchObject({ code: "upstream_error" });
    const [failed] = await db.select().from(adDrafts).where(eq(adDrafts.id, d.id));
    expect(failed).toMatchObject({ status: "failed", campaignMode: "existing", adSetMode: "existing" });
    expect(failed!.lastError).toMatch(/too small/);
    const t2 = (await publishDraft(owner, d.id, {})) as { confirmationToken: string; summary: { steps: string[] } };
    expect(t2.summary.steps[0]).toMatch(/Use existing campaign “Caregiver Leads”/);
    await publishDraft(owner, d.id, { confirmationToken: t2.confirmationToken });
    expect(meta.posts().filter((p) => p.path === "act_1110001111/campaigns")).toHaveLength(1);
    expect(meta.posts().filter((p) => p.path === "act_1110001111/adimages")).toHaveLength(2); // hashes reused
    expect(await db.select().from(campaigns).where(eq(campaigns.name, "Caregiver Leads"))).toHaveLength(1);
  });

  it("blocks publishing when the creative changed after approval", async () => {
    const { c, d } = await readyDraft();
    await updateCreative(owner, c.id, { headline: "Edited after approval" });
    await expect(publishDraft(owner, d.id, {})).rejects.toMatchObject({ code: "validation_failed" });
    const [row] = await db.select().from(adDrafts).where(eq(adDrafts.id, d.id));
    expect(row!.validation!.issues.find((i) => i.field === "creative")?.level).toBe("error");
  });

  it("publishes into an existing campaign and ad set as a single-image ad", async () => {
    const c = await approvedCreative();
    const d = await createDraft(owner, { creativeId: c.id });
    const full = await getDraft(owner, d.id);
    await updateDraft(owner, d.id, { campaignMode: "existing", campaignId: full.options.campaigns[0]!.id });
    const sets = (await getDraft(owner, d.id)).options.adSets;
    await updateDraft(owner, d.id, { adSetMode: "existing", adSetId: sets[0]!.id, ad: { storyMediaId: null } });
    const t = (await publishDraft(owner, d.id, {})) as { confirmationToken: string; warnings: { field: string }[] };
    expect(t.warnings.some((w) => w.field === "campaignId")).toBe(true); // campaign is active → note that ad stays paused
    await publishDraft(owner, d.id, { confirmationToken: t.confirmationToken });
    const posts = meta.posts();
    expect(posts.some((p) => p.path === "act_1110001111/campaigns" || p.path === "act_1110001111/adsets")).toBe(false);
    const cr = posts.find((p) => p.path === "act_1110001111/adcreatives")!.params;
    expect(cr.asset_feed_spec).toBeUndefined();
    expect(JSON.parse(cr.object_story_spec!).link_data).toMatchObject({ name: "Care at home", call_to_action: { type: "LEARN_MORE" } });
    expect(posts.find((p) => p.path === "act_1110001111/ads")!.params).toMatchObject({ adset_id: "s1", status: "PAUSED" });
  });

  it("returns Meta's preview for the draft without creating an ad", async () => {
    const { d } = await readyDraft();
    const p = await previewDraft(owner, d.id, "INSTAGRAM_STORY");
    expect(p.src).toMatch(/^https:\/\/www\.facebook\.com\//);
    const call = meta.calls.find((x) => x.path === "act_1110001111/generatepreviews")!;
    expect(call.params.ad_format).toBe("INSTAGRAM_STORY");
    expect(JSON.parse(call.params.creative!).asset_feed_spec).toBeTruthy();
    expect(meta.posts().some((x) => x.path.endsWith("/ads") || x.path.endsWith("/adcreatives"))).toBe(false);
    await expect(previewDraft(owner, d.id, "NOT_A_FORMAT")).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("access control", () => {
  it("scopes drafts to companies and requires campaigns.create", async () => {
    const c = await approvedCreative();
    const d = await createDraft(owner, { creativeId: c.id });
    const texas = (await createCompany(owner, { name: "Homecare Texas" })).id;
    const outsider = await addMember(db, owner, "mm@example.test", "marketing_manager", [{ companyId: texas }]);
    await expect(getDraft(outsider, d.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(createDraft(outsider, { creativeId: c.id })).rejects.toMatchObject({ code: "not_found" });
    const viewer = await addMember(db, owner, "viewer@example.test", "viewer", [{ companyId: ohio }]);
    await expect(createDraft(viewer, { creativeId: c.id })).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateDraft(viewer, d.id, { ad: { headline: "x" } })).rejects.toMatchObject({ code: "forbidden" });
    expect((await getDraft(viewer, d.id)).can.edit).toBe(false);
    // Org-wide tracking templates need the permission org-wide.
    const mm = await addMember(db, owner, "mm2@example.test", "advertiser", [{ companyId: ohio }]);
    await expect(saveTrackingTemplate({ ...mm, access: undefined }, { name: "Org UTM", companyId: null, params: [{ key: "utm_source", value: "facebook" }] })).resolves.toBeTruthy();
    const scoped = await db.select().from(adDrafts).where(and(eq(adDrafts.companyId, ohio)));
    expect(scoped).toHaveLength(1);
  });
});
