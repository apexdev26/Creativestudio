import { sql } from "drizzle-orm";
import { boolean, check, index, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organizations, timestamps, users } from "./core";

export const COMPANY_STATUSES = ["active", "inactive"] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    dbaName: text("dba_name"),
    slug: text("slug").notNull(),
    logoKey: text("logo_key"),
    website: text("website"),
    industry: text("industry"),
    description: text("description"),
    targetAudience: text("target_audience"),
    serviceArea: text("service_area"),
    primaryContactName: text("primary_contact_name"),
    primaryContactEmail: text("primary_contact_email"),
    primaryContactPhone: text("primary_contact_phone"),
    facebookPageId: text("facebook_page_id"),
    instagramAccountId: text("instagram_account_id"),
    metaBusinessId: text("meta_business_id"),
    metaAdAccountId: text("meta_ad_account_id"),
    advertisingObjectives: text("advertising_objectives").array().notNull().default(sql`'{}'::text[]`),
    adPreferences: jsonb("ad_preferences").$type<Record<string, unknown>>().notNull().default({}),
    preferredAiProvider: text("preferred_ai_provider"),
    status: text("status").$type<CompanyStatus>().notNull().default("active"),
    isDemo: boolean("is_demo").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    unique("companies_org_slug_uq").on(t.organizationId, t.slug),
    index("companies_org_status_idx").on(t.organizationId, t.status),
    index("companies_org_name_idx").on(t.organizationId, t.name),
    check("companies_status_chk", sql`${t.status} in ('active','inactive')`),
  ],
);

const hexColor = (col: string) => sql.raw(`(${col} is null or ${col} ~ '^#[0-9A-Fa-f]{6}$')`);

export const companyBrandGuidelines = pgTable(
  "company_brand_guidelines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .unique()
      .references(() => companies.id, { onDelete: "cascade" }),
    primaryColor: text("primary_color"),
    secondaryColor: text("secondary_color"),
    accentColor: text("accent_color"),
    fonts: text("fonts"),
    toneOfVoice: text("tone_of_voice"),
    guidelines: text("guidelines"),
    disclaimers: text("disclaimers"),
    complianceRules: text("compliance_rules"),
    doNotUse: text("do_not_use"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  () => [
    check("brand_primary_color_chk", hexColor("primary_color")),
    check("brand_secondary_color_chk", hexColor("secondary_color")),
    check("brand_accent_color_chk", hexColor("accent_color")),
  ],
);

export const companyMembers = pgTable(
  "company_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    isApprover: boolean("is_approver").notNull().default(false),
    assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("company_members_uq").on(t.companyId, t.userId), index("company_members_user_idx").on(t.userId)],
);
