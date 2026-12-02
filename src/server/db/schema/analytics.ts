import { date, index, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./core";
import { companies } from "./companies";
import { metaAdAccounts, type InsightMetrics } from "./meta";

/**
 * Daily campaign insights broken down by placement (Meta `publisher_platform` + `platform_position`).
 * Powers the Platform / Placement report filters and the placement breakdown.
 */
export const insightBreakdowns = pgTable(
  "insight_breakdowns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => metaAdAccounts.id, { onDelete: "cascade" }),
    campaignMetaId: text("campaign_meta_id").notNull(),
    day: date("day").notNull(),
    platform: text("platform").notNull(),
    position: text("position").notNull(),
    metrics: jsonb("metrics").$type<InsightMetrics>().notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("insight_breakdowns_uq").on(t.organizationId, t.campaignMetaId, t.day, t.platform, t.position),
    index("insight_breakdowns_company_day_idx").on(t.organizationId, t.companyId, t.day),
  ],
);
