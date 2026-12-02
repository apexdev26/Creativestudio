import { z } from "zod";

/** Shared (client + server) validation for Meta write operations. Budgets are in account-currency MINOR units. */

export const CAMPAIGN_OBJECTIVES = [
  "OUTCOME_AWARENESS",
  "OUTCOME_TRAFFIC",
  "OUTCOME_ENGAGEMENT",
  "OUTCOME_LEADS",
  "OUTCOME_APP_PROMOTION",
  "OUTCOME_SALES",
] as const;

export const SPECIAL_AD_CATEGORIES = ["EMPLOYMENT", "HOUSING", "FINANCIAL_PRODUCTS_SERVICES", "ISSUES_ELECTIONS_POLITICS"] as const;

export const BID_STRATEGIES = ["LOWEST_COST_WITHOUT_CAP", "LOWEST_COST_WITH_BID_CAP", "COST_CAP", "LOWEST_COST_WITH_MIN_ROAS"] as const;

export const OPTIMIZATION_GOALS = [
  "LINK_CLICKS",
  "LANDING_PAGE_VIEWS",
  "LEAD_GENERATION",
  "QUALITY_LEAD",
  "OFFSITE_CONVERSIONS",
  "REACH",
  "IMPRESSIONS",
  "POST_ENGAGEMENT",
  "THRUPLAY",
] as const;

export const CTA_TYPES = ["LEARN_MORE", "SIGN_UP", "APPLY_NOW", "CONTACT_US", "GET_QUOTE", "SUBSCRIBE", "BOOK_NOW", "SHOP_NOW", "DOWNLOAD", "GET_OFFER"] as const;

export const PREVIEW_FORMATS = [
  "DESKTOP_FEED_STANDARD",
  "MOBILE_FEED_STANDARD",
  "INSTAGRAM_STANDARD",
  "INSTAGRAM_STORY",
  "INSTAGRAM_REELS",
  "FACEBOOK_STORY_MOBILE",
  "FACEBOOK_REELS_MOBILE",
] as const;

const budget = z.coerce.number().int().min(100, "Minimum budget is 100 minor units (e.g. 1.00)").max(1_000_000_000);

export const createCampaignSchema = z
  .object({
    adAccountId: z.uuid(),
    name: z.string().trim().min(1).max(400),
    objective: z.enum(CAMPAIGN_OBJECTIVES),
    specialAdCategories: z.array(z.enum(SPECIAL_AD_CATEGORIES)).max(4).default([]),
    /** "campaign" = Advantage campaign budget; "adset" = budgets set on each ad set. */
    budgetMode: z.enum(["campaign", "adset"]).default("adset"),
    dailyBudget: budget.optional(),
    lifetimeBudget: budget.optional(),
    stopTime: z.iso.datetime({ offset: true }).optional(),
    bidStrategy: z.enum(BID_STRATEGIES).optional(),
    /** Ad set budget sharing (v24+): only applies when budgets are on ad sets. */
    adsetBudgetSharing: z.boolean().default(false),
  })
  .superRefine((v, c) => {
    if (v.budgetMode === "campaign" && !v.dailyBudget && !v.lifetimeBudget) c.addIssue({ code: "custom", path: ["dailyBudget"], message: "Campaign budget mode needs a daily or lifetime budget" });
    if (v.budgetMode === "adset" && (v.dailyBudget || v.lifetimeBudget)) c.addIssue({ code: "custom", path: ["budgetMode"], message: "Set budgets on ad sets, or switch to campaign budget" });
    if (v.dailyBudget && v.lifetimeBudget) c.addIssue({ code: "custom", path: ["lifetimeBudget"], message: "Use either a daily or a lifetime budget" });
    if (v.lifetimeBudget && !v.stopTime) c.addIssue({ code: "custom", path: ["stopTime"], message: "Lifetime budgets need an end time" });
  });

export const targetingSchema = z.object({
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1, "Pick at least one country").max(25),
  /** Optional city / region keys from Meta's targeting search (advanced). */
  ageMin: z.coerce.number().int().min(18).max(65).default(18),
  ageMax: z.coerce.number().int().min(18).max(65).default(65),
  /** 1 = male, 2 = female; empty = all. Not allowed for special ad categories. */
  genders: z.array(z.union([z.literal(1), z.literal(2)])).max(2).default([]),
  /** Meta interest ids (from targeting search). */
  interestIds: z.array(z.string().regex(/^\d+$/)).max(50).default([]),
  placements: z
    .union([
      z.literal("automatic"),
      z.object({
        publisherPlatforms: z.array(z.enum(["facebook", "instagram", "messenger", "audience_network"])).min(1),
        facebookPositions: z.array(z.enum(["feed", "story", "facebook_reels", "marketplace", "search", "video_feeds"])).default([]),
        instagramPositions: z.array(z.enum(["stream", "story", "reels", "explore"])).default([]),
      }),
    ])
    .default("automatic"),
  advantageAudience: z.boolean().default(false),
});

export const createAdSetSchema = z
  .object({
    campaignId: z.uuid(),
    name: z.string().trim().min(1).max(400),
    dailyBudget: budget.optional(),
    lifetimeBudget: budget.optional(),
    optimizationGoal: z.enum(OPTIMIZATION_GOALS),
    billingEvent: z.enum(["IMPRESSIONS", "LINK_CLICKS", "THRUPLAY"]).default("IMPRESSIONS"),
    bidStrategy: z.enum(BID_STRATEGIES).optional(),
    bidAmount: z.coerce.number().int().min(1).optional(),
    startTime: z.iso.datetime({ offset: true }).optional(),
    endTime: z.iso.datetime({ offset: true }).optional(),
    /** Local facebook_pages id — required for lead generation. */
    pageId: z.uuid().optional(),
    pixelId: z.string().regex(/^\d+$/).optional(),
    customEventType: z.enum(["LEAD", "PURCHASE", "COMPLETE_REGISTRATION", "CONTACT", "SUBMIT_APPLICATION", "SCHEDULE"]).optional(),
    destinationType: z.enum(["WEBSITE", "ON_AD", "MESSENGER", "PHONE_CALL"]).optional(),
    targeting: targetingSchema,
  })
  .superRefine((v, c) => {
    if (v.dailyBudget && v.lifetimeBudget) c.addIssue({ code: "custom", path: ["lifetimeBudget"], message: "Use either a daily or a lifetime budget" });
    if (v.lifetimeBudget && !v.endTime) c.addIssue({ code: "custom", path: ["endTime"], message: "Lifetime budgets need an end time" });
    if (v.targeting.ageMin > v.targeting.ageMax) c.addIssue({ code: "custom", path: ["targeting", "ageMin"], message: "Minimum age exceeds maximum" });
    if ((v.bidStrategy === "LOWEST_COST_WITH_BID_CAP" || v.bidStrategy === "COST_CAP") && !v.bidAmount) c.addIssue({ code: "custom", path: ["bidAmount"], message: "This bid strategy needs a bid amount" });
    if (v.optimizationGoal === "OFFSITE_CONVERSIONS" && !(v.pixelId && v.customEventType)) c.addIssue({ code: "custom", path: ["pixelId"], message: "Conversion optimization needs a pixel and event" });
  });

export const createAdSchema = z
  .object({
    adSetId: z.uuid(),
    name: z.string().trim().min(1).max(400),
    pageId: z.uuid(),
    instagramAccountId: z.uuid().optional(),
    primaryText: z.string().trim().min(1).max(2200),
    headline: z.string().trim().min(1).max(255),
    description: z.string().trim().max(255).optional(),
    link: z.url({ protocol: /^https?$/ }).max(2000),
    cta: z.enum(CTA_TYPES).default("LEARN_MORE"),
    /** UTM / tracking parameters appended by Meta, e.g. utm_source=facebook&utm_medium=paid */
    urlTags: z
      .string()
      .trim()
      .max(1000)
      .regex(/^[A-Za-z0-9_\-.~%{}=&]*$/, "Use key=value pairs joined by &")
      .optional(),
    /** Public https image URL (used when no file is uploaded). */
    imageUrl: z.url({ protocol: /^https$/ }).max(2000).optional(),
  });

export const metaActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set_status"), level: z.enum(["campaign", "adset", "ad"]), id: z.uuid(), status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]), confirmationToken: z.string().max(200).optional() }),
  z.object({
    action: z.literal("update_budget"),
    level: z.enum(["campaign", "adset"]),
    id: z.uuid(),
    dailyBudget: budget.optional(),
    lifetimeBudget: budget.optional(),
    confirmationToken: z.string().max(200).optional(),
  }),
  z.object({ action: z.literal("rename"), level: z.enum(["campaign", "adset", "ad"]), id: z.uuid(), name: z.string().trim().min(1).max(400) }),
  z.object({ action: z.literal("duplicate"), level: z.enum(["campaign", "adset", "ad"]), id: z.uuid() }),
]);
export type MetaActionInput = z.infer<typeof metaActionSchema>;

/** Currencies Meta treats with offset 1 (no minor unit) — budgets are whole units. */
const ZERO_DECIMAL = new Set(["JPY", "KRW", "CLP", "COP", "CRC", "HUF", "ISK", "IDR", "PYG", "TWD", "VND"]);
export const currencyOffset = (currency?: string | null) => (currency && ZERO_DECIMAL.has(currency) ? 1 : 100);

/** Format Meta minor units in a currency for display. */
export function formatMinor(v: number | null | undefined, currency?: string | null) {
  if (v === null || v === undefined) return "—";
  const major = v / currencyOffset(currency);
  try {
    return major.toLocaleString("en-US", { style: "currency", currency: currency || "USD" });
  } catch {
    return `${major.toFixed(2)} ${currency ?? ""}`;
  }
}
