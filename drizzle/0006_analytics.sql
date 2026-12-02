CREATE TABLE "insight_breakdowns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"company_id" uuid,
	"ad_account_id" uuid NOT NULL,
	"campaign_meta_id" text NOT NULL,
	"day" date NOT NULL,
	"platform" text NOT NULL,
	"position" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insight_breakdowns_uq" UNIQUE("organization_id","campaign_meta_id","day","platform","position")
);
--> statement-breakpoint
ALTER TABLE "insight_breakdowns" ADD CONSTRAINT "insight_breakdowns_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_breakdowns" ADD CONSTRAINT "insight_breakdowns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_breakdowns" ADD CONSTRAINT "insight_breakdowns_ad_account_id_meta_ad_accounts_id_fk" FOREIGN KEY ("ad_account_id") REFERENCES "public"."meta_ad_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "insight_breakdowns_company_day_idx" ON "insight_breakdowns" USING btree ("organization_id","company_id","day");