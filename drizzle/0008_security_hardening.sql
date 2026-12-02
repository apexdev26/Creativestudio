CREATE TABLE "mfa_recovery_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "password_reset_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"requested_ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "password_reset_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "rate_limit_buckets" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rate_limit_buckets_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "secret_vault" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"ciphertext" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secret_vault_owner_uq" UNIQUE("owner_type","owner_id"),
	CONSTRAINT "secret_vault_owner_type_chk" CHECK ("secret_vault"."owner_type" in ('meta_connection','ai_provider','user_mfa','user_mfa_pending'))
);
--> statement-breakpoint
CREATE TABLE "system_heartbeats" (
	"name" text PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"info" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "mfa_state" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "mfa_enabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "mfa_last_step" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "mfa_failed_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "secret_vault" ADD CONSTRAINT "secret_vault_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mfa_recovery_codes_user_idx" ON "mfa_recovery_codes" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "password_reset_tokens_user_idx" ON "password_reset_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "password_reset_tokens_expires_idx" ON "password_reset_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "rate_limit_buckets_expires_idx" ON "rate_limit_buckets" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "secret_vault_org_idx" ON "secret_vault" USING btree ("organization_id");--> statement-breakpoint
-- Move existing ciphertexts into the vault unchanged (same key and AAD), before RLS is switched on.
INSERT INTO "secret_vault" ("organization_id", "owner_type", "owner_id", "ciphertext")
  SELECT "organization_id", 'meta_connection', "id", "access_token_encrypted" FROM "meta_connections";--> statement-breakpoint
INSERT INTO "secret_vault" ("organization_id", "owner_type", "owner_id", "ciphertext")
  SELECT "organization_id", 'ai_provider', "id", "api_key_encrypted" FROM "ai_provider_configs";--> statement-breakpoint
-- Row-Level Security: rows are visible/writable only when app.org_id (set per transaction by the vault
-- helper) equals the row's organization. FORCE applies the policy to the table owner too; superusers and
-- BYPASSRLS roles are never subject to RLS, so the app must connect as an ordinary role (see SECURITY.md).
ALTER TABLE "secret_vault" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "secret_vault" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "secret_vault_org_isolation" ON "secret_vault"
  USING ("organization_id"::text = current_setting('app.org_id', true))
  WITH CHECK ("organization_id"::text = current_setting('app.org_id', true));--> statement-breakpoint
ALTER TABLE "meta_connections" DROP COLUMN "access_token_encrypted";--> statement-breakpoint
ALTER TABLE "ai_provider_configs" DROP COLUMN "api_key_encrypted";--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_mfa_state_chk" CHECK ("sessions"."mfa_state" in ('none','verified','pending','enroll_required'));