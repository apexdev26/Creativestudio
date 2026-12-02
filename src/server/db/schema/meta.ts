import { sql } from "drizzle-orm";
import { bigint, check, index, integer, jsonb, pgTable, text, timestamp, unique, uuid, date } from "drizzle-orm/pg-core";
import { organizations, timestamps, users } from "./core";
import { companies } from "./companies";

export const META_CONNECTION_TYPES = ["user", "system_user"] as const;
export const META_CONNECTION_STATUSES = ["active", "expired", "revoked", "error"] as const;
export type MetaConnectionStatus = (typeof META_CONNECTION_STATUSES)[number];

/** One authorised Meta identity (Facebook user via OAuth, or a Business Manager system user). */
export const metaConnections = pgTable(
  "meta_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
    connectionType: text("connection_type").$type<(typeof META_CONNECTION_TYPES)[number]>().notNull(),
    metaUserId: text("meta_user_id").notNull(),
    metaUserName: text("meta_user_name"),
    /** The token itself lives in secret_vault (owner_type 'meta_connection', RLS-protected). */
    tokenLast4: text("token_last4"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    declinedScopes: text("declined_scopes").array().notNull().default(sql`'{}'::text[]`),
    status: text("status").$type<MetaConnectionStatus>().notNull().default("active"),
    lastError: text("last_error"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique("meta_connections_org_user_uq").on(t.organizationId, t.metaUserId),
    check("meta_conn_type_chk", sql`${t.connectionType} in ('user','system_user')`),
    check("meta_conn_status_chk", sql`${t.status} in ('active','expired','revoked','error')`),
  ],
);

/** OAuth `state` values (hashed), single-use, short-lived — CSRF protection for the OAuth callback. */
export const metaOauthStates = pgTable("meta_oauth_states", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  stateHash: text("state_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const metaBusinessAccounts = pgTable(
  "meta_business_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => metaConnections.id, { onDelete: "cascade" }),
    metaBusinessId: text("meta_business_id").notNull(),
    name: text("name").notNull(),
    verificationStatus: text("verification_status"),
    ...timestamps,
  },
  (t) => [unique("meta_business_org_uq").on(t.organizationId, t.metaBusinessId)],
);

export const metaAdAccounts = pgTable(
  "meta_ad_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => metaConnections.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    /** Always stored with the act_ prefix. */
    actId: text("act_id").notNull(),
    name: text("name").notNull(),
    metaBusinessId: text("meta_business_id"),
    currency: text("currency"),
    timezoneName: text("timezone_name"),
    /** Meta account_status (1 = ACTIVE, 2 = DISABLED, 3 = UNSETTLED, 7 = PENDING_RISK_REVIEW, …). */
    accountStatus: bigint("account_status", { mode: "number" }),
    disableReason: bigint("disable_reason", { mode: "number" }),
    amountSpent: bigint("amount_spent", { mode: "number" }),
    capabilities: jsonb("capabilities").$type<string[]>().notNull().default([]),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastError: text("last_error"),
    ...timestamps,
  },
  (t) => [
    unique("meta_ad_accounts_org_act_uq").on(t.organizationId, t.actId),
    index("meta_ad_accounts_company_idx").on(t.companyId),
  ],
);

export const facebookPages = pgTable(
  "facebook_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => metaConnections.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    pageId: text("page_id").notNull(),
    name: text("name").notNull(),
    category: text("category"),
    pictureUrl: text("picture_url"),
    tasks: text("tasks").array().notNull().default(sql`'{}'::text[]`),
    ...timestamps,
  },
  (t) => [unique("facebook_pages_org_page_uq").on(t.organizationId, t.pageId), index("facebook_pages_company_idx").on(t.companyId)],
);

export const instagramAccounts = pgTable(
  "instagram_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => metaConnections.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    igUserId: text("ig_user_id").notNull(),
    username: text("username"),
    pageId: text("page_id"),
    ...timestamps,
  },
  (t) => [unique("instagram_org_ig_uq").on(t.organizationId, t.igUserId), index("instagram_company_idx").on(t.companyId)],
);

/** Mirrors of Meta objects. meta_*_id NULL would mean a local draft (not used in P2: we always create on Meta, PAUSED). */
export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => metaAdAccounts.id, { onDelete: "cascade" }),
    metaCampaignId: text("meta_campaign_id").notNull(),
    name: text("name").notNull(),
    objective: text("objective"),
    status: text("status"),
    effectiveStatus: text("effective_status"),
    buyingType: text("buying_type"),
    /** Budgets in account-currency minor units (Meta returns strings). */
    dailyBudget: bigint("daily_budget", { mode: "number" }),
    lifetimeBudget: bigint("lifetime_budget", { mode: "number" }),
    specialAdCategories: text("special_ad_categories").array().notNull().default(sql`'{}'::text[]`),
    startTime: timestamp("start_time", { withTimezone: true }),
    stopTime: timestamp("stop_time", { withTimezone: true }),
    metaCreatedTime: timestamp("meta_created_time", { withTimezone: true }),
    metaUpdatedTime: timestamp("meta_updated_time", { withTimezone: true }),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    unique("campaigns_org_meta_uq").on(t.organizationId, t.metaCampaignId),
    index("campaigns_org_company_idx").on(t.organizationId, t.companyId),
    index("campaigns_account_idx").on(t.adAccountId),
  ],
);

export const adSets = pgTable(
  "ad_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => metaAdAccounts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
    metaCampaignId: text("meta_campaign_id").notNull(),
    metaAdSetId: text("meta_ad_set_id").notNull(),
    name: text("name").notNull(),
    status: text("status"),
    effectiveStatus: text("effective_status"),
    dailyBudget: bigint("daily_budget", { mode: "number" }),
    lifetimeBudget: bigint("lifetime_budget", { mode: "number" }),
    optimizationGoal: text("optimization_goal"),
    billingEvent: text("billing_event"),
    bidStrategy: text("bid_strategy"),
    bidAmount: bigint("bid_amount", { mode: "number" }),
    targeting: jsonb("targeting").$type<Record<string, unknown>>(),
    promotedObject: jsonb("promoted_object").$type<Record<string, unknown>>(),
    startTime: timestamp("start_time", { withTimezone: true }),
    endTime: timestamp("end_time", { withTimezone: true }),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [unique("ad_sets_org_meta_uq").on(t.organizationId, t.metaAdSetId), index("ad_sets_campaign_idx").on(t.campaignId)],
);

export const adCreatives = pgTable(
  "ad_creatives",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => metaAdAccounts.id, { onDelete: "cascade" }),
    metaCreativeId: text("meta_creative_id").notNull(),
    name: text("name"),
    format: text("format"),
    objectStorySpec: jsonb("object_story_spec").$type<Record<string, unknown>>(),
    thumbnailUrl: text("thumbnail_url"),
    /** Set in Phase 6 when built from an approved creative variation. */
    creativeVariationId: uuid("creative_variation_id"),
    creativeVersionNo: integer("creative_version_no"),
    ...timestamps,
  },
  (t) => [unique("ad_creatives_org_meta_uq").on(t.organizationId, t.metaCreativeId)],
);

export const ads = pgTable(
  "ads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => metaAdAccounts.id, { onDelete: "cascade" }),
    adSetId: uuid("ad_set_id").references(() => adSets.id, { onDelete: "cascade" }),
    metaAdSetId: text("meta_ad_set_id").notNull(),
    metaAdId: text("meta_ad_id").notNull(),
    metaCreativeId: text("meta_creative_id"),
    name: text("name").notNull(),
    status: text("status"),
    effectiveStatus: text("effective_status"),
    publishedBy: uuid("published_by").references(() => users.id, { onDelete: "set null" }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [unique("ads_org_meta_uq").on(t.organizationId, t.metaAdId), index("ads_ad_set_idx").on(t.adSetId)],
);

/** Daily insights per object. Metrics JSON holds spend/impressions/reach/clicks/… as numbers. */
export const reportingSnapshots = pgTable(
  "reporting_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => metaAdAccounts.id, { onDelete: "cascade" }),
    level: text("level").$type<"account" | "campaign" | "adset" | "ad">().notNull(),
    entityMetaId: text("entity_meta_id").notNull(),
    day: date("day").notNull(),
    metrics: jsonb("metrics").$type<InsightMetrics>().notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("reporting_snapshots_uq").on(t.organizationId, t.level, t.entityMetaId, t.day),
    index("reporting_snapshots_company_day_idx").on(t.organizationId, t.companyId, t.day),
    // Analytics scans one level over a date range (Phase 10 benchmark: ad-level 14-day scan used the unique index above).
    index("reporting_snapshots_org_level_day_idx").on(t.organizationId, t.level, t.day),
    check("reporting_level_chk", sql`${t.level} in ('account','campaign','adset','ad')`),
  ],
);

export interface InsightMetrics {
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  leads: number;
  conversions: number;
  videoViews: number;
  /** Post engagement actions (added Phase 7; absent on older rows = 0). */
  engagement?: number;
  /** Purchase conversion value in account currency (for ROAS; added Phase 7). */
  conversionValue?: number;
}

/**
 * Server-issued one-time confirmation for spend-affecting actions (activate, budget change, publish).
 * Bound to the sha256 of the exact canonical payload; consumed on use.
 */
export const metaActionConfirmations = pgTable("meta_action_confirmations", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  action: text("action").notNull(),
  payloadHash: text("payload_hash").notNull(),
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
