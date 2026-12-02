CREATE TABLE "creative_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"variation_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	"size_key" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	CONSTRAINT "creative_assets_uq" UNIQUE("version_id","role","size_key")
);
--> statement-breakpoint
CREATE TABLE "creative_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"title" text NOT NULL,
	"prompt" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creative_request_companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"adapted_prompt" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creative_request_companies_uq" UNIQUE("request_id","company_id"),
	CONSTRAINT "crc_status_chk" CHECK ("creative_request_companies"."status" in ('pending','queued','processing','completed','failed','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "creative_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"title" text NOT NULL,
	"prompt" text NOT NULL,
	"options" jsonb NOT NULL,
	"text_provider_key" text,
	"text_model" text,
	"image_provider_key" text,
	"image_model" text,
	"state" text DEFAULT 'active' NOT NULL,
	"notified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creative_requests_state_chk" CHECK ("creative_requests"."state" in ('active','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "creative_variations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"request_id" uuid,
	"request_company_id" uuid,
	"variation_no" integer DEFAULT 1 NOT NULL,
	"creative_type" text NOT NULL,
	"title" text NOT NULL,
	"headline" text DEFAULT '' NOT NULL,
	"primary_text" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"cta" text DEFAULT 'LEARN_MORE' NOT NULL,
	"destination_url" text,
	"notes" text,
	"image_prompt" text,
	"cards" jsonb,
	"brand_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"generation_status" text DEFAULT 'pending' NOT NULL,
	"generation_error" text,
	"image_job_id" uuid,
	"approval_status" text DEFAULT 'draft' NOT NULL,
	"assigned_approver_id" uuid,
	"current_version_no" integer DEFAULT 0 NOT NULL,
	"compliance" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"text_provider_key" text,
	"text_model" text,
	"image_provider_key" text,
	"image_model" text,
	"created_by" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cv_generation_status_chk" CHECK ("creative_variations"."generation_status" in ('pending','queued','processing','completed','failed','cancelled')),
	CONSTRAINT "cv_approval_status_chk" CHECK ("creative_variations"."approval_status" in ('draft','pending','approved','rejected','revision_requested'))
);
--> statement-breakpoint
CREATE TABLE "creative_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"variation_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"content" jsonb NOT NULL,
	"change_note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creative_versions_uq" UNIQUE("variation_id","version_no")
);
--> statement-breakpoint
CREATE TABLE "media_library" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"campaign_id" uuid,
	"storage_key" text NOT NULL,
	"filename" text NOT NULL,
	"title" text,
	"notes" text,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"checksum" text NOT NULL,
	"root_id" uuid,
	"version_no" integer DEFAULT 1 NOT NULL,
	"ai_job_id" uuid,
	"uploaded_by" uuid,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_kind_chk" CHECK ("media_library"."kind" in ('image','video')),
	CONSTRAINT "media_source_chk" CHECK ("media_library"."source" in ('ai_generated','uploaded')),
	CONSTRAINT "media_version_chk" CHECK ("media_library"."version_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "creative_assets" ADD CONSTRAINT "creative_assets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_assets" ADD CONSTRAINT "creative_assets_variation_id_creative_variations_id_fk" FOREIGN KEY ("variation_id") REFERENCES "public"."creative_variations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_assets" ADD CONSTRAINT "creative_assets_version_id_creative_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."creative_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_assets" ADD CONSTRAINT "creative_assets_media_id_media_library_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media_library"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_prompts" ADD CONSTRAINT "creative_prompts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_prompts" ADD CONSTRAINT "creative_prompts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_request_companies" ADD CONSTRAINT "creative_request_companies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_request_companies" ADD CONSTRAINT "creative_request_companies_request_id_creative_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."creative_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_request_companies" ADD CONSTRAINT "creative_request_companies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_request_companies" ADD CONSTRAINT "creative_request_companies_job_id_ai_generation_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."ai_generation_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_requests" ADD CONSTRAINT "creative_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_requests" ADD CONSTRAINT "creative_requests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_variations" ADD CONSTRAINT "creative_variations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_variations" ADD CONSTRAINT "creative_variations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_variations" ADD CONSTRAINT "creative_variations_request_id_creative_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."creative_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_variations" ADD CONSTRAINT "creative_variations_request_company_id_creative_request_companies_id_fk" FOREIGN KEY ("request_company_id") REFERENCES "public"."creative_request_companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_variations" ADD CONSTRAINT "creative_variations_image_job_id_ai_generation_jobs_id_fk" FOREIGN KEY ("image_job_id") REFERENCES "public"."ai_generation_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_variations" ADD CONSTRAINT "creative_variations_assigned_approver_id_users_id_fk" FOREIGN KEY ("assigned_approver_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_variations" ADD CONSTRAINT "creative_variations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_versions" ADD CONSTRAINT "creative_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_versions" ADD CONSTRAINT "creative_versions_variation_id_creative_variations_id_fk" FOREIGN KEY ("variation_id") REFERENCES "public"."creative_variations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_versions" ADD CONSTRAINT "creative_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_library" ADD CONSTRAINT "media_library_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_library" ADD CONSTRAINT "media_library_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_library" ADD CONSTRAINT "media_library_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_library" ADD CONSTRAINT "media_library_root_id_media_library_id_fk" FOREIGN KEY ("root_id") REFERENCES "public"."media_library"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_library" ADD CONSTRAINT "media_library_ai_job_id_ai_generation_jobs_id_fk" FOREIGN KEY ("ai_job_id") REFERENCES "public"."ai_generation_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_library" ADD CONSTRAINT "media_library_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "creative_assets_variation_idx" ON "creative_assets" USING btree ("variation_id");--> statement-breakpoint
CREATE INDEX "creative_assets_media_idx" ON "creative_assets" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "creative_prompts_org_idx" ON "creative_prompts" USING btree ("organization_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "creative_requests_org_created_idx" ON "creative_requests" USING btree ("organization_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "creative_variations_org_company_idx" ON "creative_variations" USING btree ("organization_id","company_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "creative_variations_request_idx" ON "creative_variations" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "creative_variations_approver_idx" ON "creative_variations" USING btree ("assigned_approver_id","approval_status");--> statement-breakpoint
CREATE INDEX "media_org_company_created_idx" ON "media_library" USING btree ("organization_id","company_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "media_root_idx" ON "media_library" USING btree ("root_id");--> statement-breakpoint
CREATE INDEX "media_tags_idx" ON "media_library" USING gin ("tags");