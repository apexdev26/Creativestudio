import { z } from "zod";
import { CAMPAIGN_OBJECTIVES, CTA_TYPES, OPTIMIZATION_GOALS, SPECIAL_AD_CATEGORIES, targetingSchema } from "./meta";

/** Shared (client + server) validation for the ad publishing wizard. Budgets are account-currency MINOR units. */

const budget = z.coerce.number().int().min(100, "Minimum budget is 100 minor units (e.g. 1.00)").max(1_000_000_000);

export const URL_TAGS_RE = /^[A-Za-z0-9_\-.~%{}=&]*$/;

export const trackingParamSchema = z.object({
  key: z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_\-.]+$/, "Keys may use letters, numbers, _ - ."),
  value: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_\-.~%{}]+$/, "Use letters, numbers, _ - . ~ % or Meta parameters like {{campaign.name}}"),
});

export const trackingTemplateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  companyId: z.uuid().nullable().default(null),
  params: z.array(trackingParamSchema).min(1).max(20),
  isDefault: z.boolean().default(false),
});

/** Build Meta `url_tags` (key=value&…). Values are URL-encoded except Meta's {{dynamic}} macros. */
export function buildUrlTags(params: { key: string; value: string }[]) {
  return params.map((p) => `${encodeURIComponent(p.key)}=${p.value.replace(/[^A-Za-z0-9_\-.~%{}]/g, (c) => encodeURIComponent(c))}`).join("&");
}

export const DYNAMIC_PARAMS = ["{{campaign.id}}", "{{campaign.name}}", "{{adset.id}}", "{{adset.name}}", "{{ad.id}}", "{{ad.name}}", "{{placement}}", "{{site_source_name}}"] as const;

export const STANDARD_UTM = [
  { key: "utm_source", value: "{{site_source_name}}" },
  { key: "utm_medium", value: "paid_social" },
  { key: "utm_campaign", value: "{{campaign.name}}" },
  { key: "utm_content", value: "{{ad.name}}" },
  { key: "utm_term", value: "{{placement}}" },
];

export const newCampaignSpecSchema = z
  .object({
    name: z.string().trim().min(1).max(400),
    objective: z.enum(CAMPAIGN_OBJECTIVES),
    specialAdCategories: z.array(z.enum(SPECIAL_AD_CATEGORIES)).max(4).default([]),
    budgetMode: z.enum(["campaign", "adset"]).default("adset"),
    dailyBudget: budget.optional(),
    adsetBudgetSharing: z.boolean().default(false),
  })
  .superRefine((v, c) => {
    if (v.budgetMode === "campaign" && !v.dailyBudget) c.addIssue({ code: "custom", path: ["dailyBudget"], message: "Campaign budget needs a daily budget" });
    if (v.budgetMode === "adset" && v.dailyBudget) c.addIssue({ code: "custom", path: ["dailyBudget"], message: "Budgets are set on the ad set in this mode" });
  });

export const newAdSetSpecSchema = z.object({
  name: z.string().trim().min(1).max(400),
  dailyBudget: budget.optional(),
  optimizationGoal: z.enum(OPTIMIZATION_GOALS),
  billingEvent: z.enum(["IMPRESSIONS", "LINK_CLICKS", "THRUPLAY"]).default("IMPRESSIONS"),
  destinationType: z.enum(["WEBSITE", "ON_AD", "MESSENGER", "PHONE_CALL"]).optional(),
  pixelId: z.string().regex(/^\d+$/).optional(),
  customEventType: z.enum(["LEAD", "PURCHASE", "COMPLETE_REGISTRATION", "CONTACT", "SUBMIT_APPLICATION", "SCHEDULE"]).optional(),
  targeting: targetingSchema,
});

export const draftAdContentSchema = z.object({
  name: z.string().trim().min(1).max(400),
  format: z.enum(["single_image", "carousel"]),
  primaryText: z.string().trim().max(2200),
  headline: z.string().trim().max(255),
  description: z.string().trim().max(255),
  cta: z.enum(CTA_TYPES),
  link: z.string().trim().max(2000),
  urlTags: z.string().trim().max(1000).regex(URL_TAGS_RE, "Use key=value pairs joined by &"),
  trackingTemplateId: z.uuid().nullable(),
  feedMediaId: z.uuid().nullable(),
  storyMediaId: z.uuid().nullable(),
});

export const draftPatchSchema = z
  .object({
    adAccountId: z.uuid().nullable(),
    pageId: z.uuid().nullable(),
    instagramAccountId: z.uuid().nullable(),
    campaignMode: z.enum(["existing", "new"]),
    campaignId: z.uuid().nullable(),
    newCampaign: newCampaignSpecSchema.nullable(),
    adSetMode: z.enum(["existing", "new"]),
    adSetId: z.uuid().nullable(),
    newAdSet: newAdSetSpecSchema.nullable(),
    ad: draftAdContentSchema.partial(),
  })
  .partial();

export type DraftPatch = z.infer<typeof draftPatchSchema>;

export const PREVIEW_PLACEMENTS = [
  { format: "MOBILE_FEED_STANDARD", label: "Facebook Feed", slot: "feed" },
  { format: "INSTAGRAM_STANDARD", label: "Instagram Feed", slot: "feed" },
  { format: "INSTAGRAM_STORY", label: "Instagram Stories", slot: "story" },
  { format: "INSTAGRAM_REELS", label: "Instagram Reels", slot: "story" },
  { format: "FACEBOOK_STORY_MOBILE", label: "Facebook Stories", slot: "story" },
  { format: "FACEBOOK_REELS_MOBILE", label: "Facebook Reels", slot: "story" },
  { format: "DESKTOP_FEED_STANDARD", label: "Facebook Desktop Feed", slot: "feed" },
] as const;
