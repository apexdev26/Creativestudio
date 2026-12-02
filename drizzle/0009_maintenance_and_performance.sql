ALTER TABLE "approval_assignments" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approval_assignments" ADD COLUMN "escalated_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "reporting_snapshots_org_level_day_idx" ON "reporting_snapshots" USING btree ("organization_id","level","day");--> statement-breakpoint
CREATE INDEX "approval_assignments_due_idx" ON "approval_assignments" USING btree ("status","due_at");