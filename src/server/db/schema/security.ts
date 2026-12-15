import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { organizations, users } from "./core";

export const SECRET_OWNER_TYPES = ["meta_connection", "ai_provider", "user_mfa", "user_mfa_pending", "email_smtp"] as const;
export type SecretOwnerType = (typeof SECRET_OWNER_TYPES)[number];

/**
 * Encrypted secrets (Meta tokens, AI keys, TOTP seeds), kept apart from the metadata tables so they can be
 * protected by Postgres Row-Level Security: rows are only visible inside a transaction whose
 * `app.org_id` setting matches (see src/server/security/vault.ts and migration 0008).
 */
export const secretVault = pgTable(
  "secret_vault",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    ownerType: text("owner_type").$type<SecretOwnerType>().notNull(),
    ownerId: uuid("owner_id").notNull(),
    /** AES-256-GCM envelope from encryptSecret(). */
    ciphertext: text("ciphertext").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("secret_vault_owner_uq").on(t.ownerType, t.ownerId),
    index("secret_vault_org_idx").on(t.organizationId),
    check("secret_vault_owner_type_chk", sql`${t.ownerType} in ('meta_connection','ai_provider','user_mfa','user_mfa_pending','email_smtp')`),
  ],
);

/** One-time MFA recovery codes (HMAC-hashed; shown to the user once). */
export const mfaRecoveryCodes = pgTable(
  "mfa_recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mfa_recovery_codes_user_idx").on(t.userId)],
);

/** Password reset links (hashed token, single use, short TTL). */
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    requestedIp: text("requested_ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("password_reset_tokens_user_idx").on(t.userId), index("password_reset_tokens_expires_idx").on(t.expiresAt)],
);

/** Pending sign-in email changes: confirmed by a single-use link sent to the NEW address. */
export const emailChangeTokens = pgTable(
  "email_change_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    newEmail: text("new_email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("email_change_tokens_user_idx").on(t.userId), index("email_change_tokens_expires_idx").on(t.expiresAt)],
);

/** Shared fixed-window rate-limit counters (used when RATE_LIMIT_STORE=database, i.e. several app instances). */
export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] }), index("rate_limit_buckets_expires_idx").on(t.expiresAt)],
);

/** Liveness of background processes (worker), surfaced by /api/health/ready. */
export const systemHeartbeats = pgTable("system_heartbeats", {
  name: text("name").primaryKey(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  info: jsonb("info").$type<Record<string, unknown>>().notNull().default({}),
});
