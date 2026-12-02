import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations, timestamps, users } from "./core";
import { companies } from "./companies";
import { adSets, ads, campaigns, facebookPages, instagramAccounts, metaAdAccounts } from "./meta";
import { creativeVariations } from "./creatives";

/** Reusable UTM / tracking templates (requirements: tracking_parameters). company_id NULL = organization-wide. */
export const trackingParameters = pgTable(
  "tracking_parameters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Ordered key/value pairs; values may use Meta dynamic parameters such as {{campaign.name}}. */
    params: jsonb("params").$type<{ key: string; value: string }[]>().notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("tracking_parameters_org_idx").on(t.organizationId, t.companyId)],
);

export const DRAFT_STATUSES = ["draft", "publishing", "published", "failed"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export interface NewCampaignSpec {
  name: string;
  objective: string;
  specialAdCategories: string[];
  budgetMode: "campaign" | "adset";
  dailyBudget?: number;
  adsetBudgetSharing: boolean;
}

export interface NewAdSetSpec {
  name: string;
  dailyBudget?: number;
  optimizationGoal: string;
  billingEvent: "IMPRESSIONS" | "LINK_CLICKS" | "THRUPLAY";
  destinationType?: "WEBSITE" | "ON_AD" | "MESSENGER" | "PHONE_CALL";
  pixelId?: string;
  customEventType?: string;
  targeting: {
    countries: string[];
    ageMin: number;
    ageMax: number;
    genders: (1 | 2)[];
    interestIds: string[];
    placements: "automatic" | { publisherPlatforms: string[]; facebookPositions: string[]; instagramPositions: string[] };
    advantageAudience: boolean;
  };
}

export interface DraftAdContent {
  name: string;
  format: "single_image" | "carousel";
  primaryText: string;
  headline: string;
  description: string;
  cta: string;
  link: string;
  urlTags: string;
  trackingTemplateId: string | null;
  /** Media ids from the approved version: feed image (1:1 / 4:5) and optional 9:16 image for Stories/Reels. */
  feedMediaId: string | null;
  storyMediaId: string | null;
}

export interface DraftProgress {
  /** Local ids of objects created on Meta by this draft (resume after partial failure). */
  campaignId?: string;
  adSetId?: string;
  imageHashes?: Record<string, string>;
  metaCreativeId?: string;
  metaAdId?: string;
  adId?: string;
}

export interface ValidationIssue {
  level: "error" | "warning" | "info";
  field: string;
  message: string;
}

/**
 * An ad being prepared from an approved creative. Nothing is sent to Meta until publish; publishing creates
 * every object PAUSED and records progress so a partial failure can be resumed without duplicates.
 */
export const adDrafts = pgTable(
  "ad_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    creativeVariationId: uuid("creative_variation_id")
      .notNull()
      .references(() => creativeVariations.id, { onDelete: "cascade" }),
    /** The approved version this ad is built from (re-checked at publish). */
    creativeVersionNo: integer("creative_version_no").notNull(),
    adAccountId: uuid("ad_account_id").references(() => metaAdAccounts.id, { onDelete: "set null" }),
    pageId: uuid("page_id").references(() => facebookPages.id, { onDelete: "set null" }),
    instagramAccountId: uuid("instagram_account_id").references(() => instagramAccounts.id, { onDelete: "set null" }),
    campaignMode: text("campaign_mode").$type<"existing" | "new">().notNull().default("existing"),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    newCampaign: jsonb("new_campaign").$type<NewCampaignSpec>(),
    adSetMode: text("ad_set_mode").$type<"existing" | "new">().notNull().default("existing"),
    adSetId: uuid("ad_set_id").references(() => adSets.id, { onDelete: "set null" }),
    newAdSet: jsonb("new_ad_set").$type<NewAdSetSpec>(),
    ad: jsonb("ad").$type<DraftAdContent>().notNull(),
    status: text("status").$type<DraftStatus>().notNull().default("draft"),
    progress: jsonb("progress").$type<DraftProgress>().notNull().default({}),
    validation: jsonb("validation").$type<{ issues: ValidationIssue[]; checkedAt: string } | null>(),
    lastError: text("last_error"),
    publishedAdId: uuid("published_ad_id").references(() => ads.id, { onDelete: "set null" }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedBy: uuid("published_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("ad_drafts_org_company_idx").on(t.organizationId, t.companyId, t.updatedAt.desc()),
    index("ad_drafts_creative_idx").on(t.creativeVariationId),
    check("ad_drafts_status_chk", sql`${t.status} in ('draft','publishing','published','failed')`),
    check("ad_drafts_campaign_mode_chk", sql`${t.campaignMode} in ('existing','new')`),
    check("ad_drafts_adset_mode_chk", sql`${t.adSetMode} in ('existing','new')`),
  ],
);
