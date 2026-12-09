import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, unique, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { organizations, timestamps, users } from "./core";
import { companies } from "./companies";
import { campaigns } from "./meta";
import { aiGenerationJobs, type AiProviderKey } from "./ai";

// ── Media library ────────────────────────────────────────────────────────────

export const MEDIA_KINDS = ["image", "video"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];
export const MEDIA_SOURCES = ["ai_generated", "uploaded"] as const;
export type MediaSource = (typeof MEDIA_SOURCES)[number];

/**
 * Every stored image/video. Versions of the same item share `root_id` (null on the first version)
 * and increase `version_no`. Soft-deleted rows keep their object until a purge job (Phase 9).
 */
export const mediaLibrary = pgTable(
  "media_library",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    storageKey: text("storage_key").notNull(),
    filename: text("filename").notNull(),
    title: text("title"),
    notes: text("notes"),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    durationMs: integer("duration_ms"),
    kind: text("kind").$type<MediaKind>().notNull(),
    source: text("source").$type<MediaSource>().notNull(),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    /** SHA-256 hex of the stored bytes. */
    checksum: text("checksum").notNull(),
    rootId: uuid("root_id").references((): AnyPgColumn => mediaLibrary.id, { onDelete: "cascade" }),
    versionNo: integer("version_no").notNull().default(1),
    aiJobId: uuid("ai_job_id").references(() => aiGenerationJobs.id, { onDelete: "set null" }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("media_org_company_created_idx").on(t.organizationId, t.companyId, t.createdAt.desc()),
    index("media_root_idx").on(t.rootId),
    index("media_tags_idx").using("gin", t.tags),
    check("media_kind_chk", sql`${t.kind} in ('image','video')`),
    check("media_source_chk", sql`${t.source} in ('ai_generated','uploaded')`),
    check("media_version_chk", sql`${t.versionNo} >= 1`),
  ],
);

// ── Creative requests ────────────────────────────────────────────────────────

// Relative import: drizzle-kit loads schema files without path aliases.
import { CREATIVE_TYPES, type CreativeType } from "../../../lib/creative-options";
export { CREATIVE_TYPES, type CreativeType };

export interface CreativeSize {
  key: string;
  width: number;
  height: number;
  label?: string;
}

export interface CreativeOptions {
  creativeType: CreativeType;
  styles: string[];
  customStyle?: string;
  sizes: CreativeSize[];
  variations: number;
  /** Carousel only: cards per carousel. */
  cards?: number;
  objective?: string;
  destinationUrl?: string;
  quality: "low" | "medium" | "high";
  useBrandGuidelines: boolean;
  overlayLogo: boolean;
  /**
   * none: no text · headline: headline only · poster: designed greeting/announcement poster (headline + supporting line, logo top-center)
   * · infoad: info-style lead ad (hook headline, banner message, CTA with phone, email and website from the company profile, logo top-left).
   */
  textInImage: "none" | "headline" | "poster" | "infoad";
  /** infoad only: one extra line printed exactly under the CTA (e.g. office phone numbers). */
  extraLine?: string;
  autoCompliance: boolean;
  submitForApproval: boolean;
  /** Redesign / existing variation sources. */
  sourceMediaId?: string;
  sourceVariationId?: string;
}

export const creativeRequests = pgTable(
  "creative_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    prompt: text("prompt").notNull(),
    options: jsonb("options").$type<CreativeOptions>().notNull(),
    textProviderKey: text("text_provider_key").$type<AiProviderKey>(),
    textModel: text("text_model"),
    imageProviderKey: text("image_provider_key").$type<AiProviderKey>(),
    imageModel: text("image_model"),
    /** Only 'active' or 'cancelled' are stored; progress is derived from companies + variations. */
    state: text("state").$type<"active" | "cancelled">().notNull().default("active"),
    /** Set once when everything finished and the creator was notified. */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("creative_requests_org_created_idx").on(t.organizationId, t.createdAt.desc()), check("creative_requests_state_chk", sql`${t.state} in ('active','cancelled')`)],
);

export const GENERATION_STATUSES = ["pending", "queued", "processing", "completed", "failed", "cancelled"] as const;
export type GenerationStatus = (typeof GENERATION_STATUSES)[number];

export const creativeRequestCompanies = pgTable(
  "creative_request_companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestId: uuid("request_id")
      .notNull()
      .references(() => creativeRequests.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    adaptedPrompt: text("adapted_prompt"),
    status: text("status").$type<GenerationStatus>().notNull().default("queued"),
    error: text("error"),
    jobId: uuid("job_id").references(() => aiGenerationJobs.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    unique("creative_request_companies_uq").on(t.requestId, t.companyId),
    check("crc_status_chk", sql`${t.status} in ('pending','queued','processing','completed','failed','cancelled')`),
  ],
);

// ── Creatives (variations), versions and assets ─────────────────────────────

export const APPROVAL_STATUSES = ["draft", "pending", "approved", "rejected", "revision_requested"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export interface CarouselCard {
  headline: string;
  description: string;
  imagePrompt: string;
}

export interface ComplianceResult {
  ai?: {
    status: "pass" | "needs_review" | "high_risk";
    summary: string;
    findings: { area: string; severity: "info" | "warning" | "high"; issue: string; suggestion: string }[];
    missingDisclaimers: string[];
    provider: string;
    model: string;
    checkedAt: string;
    versionNo: number;
  };
  manual?: { status: "pass" | "needs_review" | "high_risk"; note: string; reviewedBy: string; reviewedByName: string; reviewedAt: string; versionNo: number };
}

/** The copy + image prompt content captured in every version. */
export interface CreativeContent {
  title: string;
  headline: string;
  primaryText: string;
  description: string;
  cta: string;
  destinationUrl: string | null;
  notes: string | null;
  imagePrompt: string | null;
  cards: CarouselCard[] | null;
}

export const creativeVariations = pgTable(
  "creative_variations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    requestId: uuid("request_id").references(() => creativeRequests.id, { onDelete: "set null" }),
    requestCompanyId: uuid("request_company_id").references(() => creativeRequestCompanies.id, { onDelete: "set null" }),
    variationNo: integer("variation_no").notNull().default(1),
    creativeType: text("creative_type").$type<CreativeType>().notNull(),
    title: text("title").notNull(),
    headline: text("headline").notNull().default(""),
    primaryText: text("primary_text").notNull().default(""),
    description: text("description").notNull().default(""),
    cta: text("cta").notNull().default("LEARN_MORE"),
    destinationUrl: text("destination_url"),
    notes: text("notes"),
    imagePrompt: text("image_prompt"),
    cards: jsonb("cards").$type<CarouselCard[]>(),
    /** Brand facts used at generation time (so later profile edits don't rewrite history). */
    brandSnapshot: jsonb("brand_snapshot").$type<Record<string, unknown>>().notNull().default({}),
    generationStatus: text("generation_status").$type<GenerationStatus>().notNull().default("pending"),
    generationError: text("generation_error"),
    imageJobId: uuid("image_job_id").references(() => aiGenerationJobs.id, { onDelete: "set null" }),
    approvalStatus: text("approval_status").$type<ApprovalStatus>().notNull().default("draft"),
    assignedApproverId: uuid("assigned_approver_id").references(() => users.id, { onDelete: "set null" }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    /** The exact version that was approved (kept after later edits for history). */
    approvedVersionNo: integer("approved_version_no"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    currentVersionNo: integer("current_version_no").notNull().default(0),
    compliance: jsonb("compliance").$type<ComplianceResult>().notNull().default({}),
    textProviderKey: text("text_provider_key").$type<AiProviderKey>(),
    textModel: text("text_model"),
    imageProviderKey: text("image_provider_key").$type<AiProviderKey>(),
    imageModel: text("image_model"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("creative_variations_org_company_idx").on(t.organizationId, t.companyId, t.createdAt.desc()),
    index("creative_variations_request_idx").on(t.requestId),
    index("creative_variations_approver_idx").on(t.assignedApproverId, t.approvalStatus),
    check("cv_generation_status_chk", sql`${t.generationStatus} in ('pending','queued','processing','completed','failed','cancelled')`),
    check("cv_approval_status_chk", sql`${t.approvalStatus} in ('draft','pending','approved','rejected','revision_requested')`),
  ],
);

export const creativeVersions = pgTable(
  "creative_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    variationId: uuid("variation_id")
      .notNull()
      .references(() => creativeVariations.id, { onDelete: "cascade" }),
    versionNo: integer("version_no").notNull(),
    content: jsonb("content").$type<CreativeContent>().notNull(),
    changeNote: text("change_note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("creative_versions_uq").on(t.variationId, t.versionNo)],
);

export const creativeAssets = pgTable(
  "creative_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    variationId: uuid("variation_id")
      .notNull()
      .references(() => creativeVariations.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => creativeVersions.id, { onDelete: "cascade" }),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => mediaLibrary.id, { onDelete: "restrict" }),
    /** 'primary' or 'card_1'…'card_10'. */
    role: text("role").notNull().default("primary"),
    sizeKey: text("size_key").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
  },
  (t) => [
    unique("creative_assets_uq").on(t.versionId, t.role, t.sizeKey),
    index("creative_assets_variation_idx").on(t.variationId),
    index("creative_assets_media_idx").on(t.mediaId),
  ],
);

/** Saved prompts for reuse (prompt management). */
export const creativePrompts = pgTable(
  "creative_prompts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    prompt: text("prompt").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("creative_prompts_org_idx").on(t.organizationId, t.createdAt.desc())],
);

// ── Approval workflow (Phase 5) ──────────────────────────────────────────────

export const ASSIGNMENT_STATUSES = ["pending", "approved", "rejected", "revision_requested", "closed"] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

/** Who has been asked to review a creative. One row per (creative, reviewer); reopened on each new round. */
export const approvalAssignments = pgTable(
  "approval_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    variationId: uuid("variation_id")
      .notNull()
      .references(() => creativeVariations.id, { onDelete: "cascade" }),
    assigneeId: uuid("assignee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
    status: text("status").$type<AssignmentStatus>().notNull().default("pending"),
    message: text("message"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** "Due soon" reminder sent to the assignee (once per due date). */
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    /** Overdue escalation sent (once per due date). */
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
  },
  (t) => [
    unique("approval_assignments_uq").on(t.variationId, t.assigneeId),
    index("approval_assignments_assignee_idx").on(t.assigneeId, t.status),
    index("approval_assignments_due_idx").on(t.status, t.dueAt),
    check("approval_assignment_status_chk", sql`${t.status} in ('pending','approved','rejected','revision_requested','closed')`),
  ],
);

export const APPROVAL_EVENTS = ["submitted", "approved", "rejected", "revision_requested", "revision_uploaded", "reapproval_required", "assignment_removed"] as const;
export type ApprovalEvent = (typeof APPROVAL_EVENTS)[number];

/** Append-only approval history (requirements: creative_approvals). Never updated or deleted by the app. */
export const creativeApprovals = pgTable(
  "creative_approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    variationId: uuid("variation_id")
      .notNull()
      .references(() => creativeVariations.id, { onDelete: "cascade" }),
    versionNo: integer("version_no").notNull(),
    event: text("event").$type<ApprovalEvent>().notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    /** Snapshot so history stays readable if the user is removed. */
    actorName: text("actor_name"),
    feedback: text("feedback"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("creative_approvals_variation_idx").on(t.variationId, t.createdAt),
    index("creative_approvals_org_created_idx").on(t.organizationId, t.createdAt.desc()),
    check(
      "creative_approvals_event_chk",
      sql`${t.event} in ('submitted','approved','rejected','revision_requested','revision_uploaded','reapproval_required','assignment_removed')`,
    ),
  ],
);

export interface Annotation {
  mediaId: string;
  /** Rectangle as fractions (0–1) of the image width/height. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export const approvalComments = pgTable(
  "approval_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    variationId: uuid("variation_id")
      .notNull()
      .references(() => creativeVariations.id, { onDelete: "cascade" }),
    versionNo: integer("version_no").notNull(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name"),
    body: text("body").notNull(),
    annotation: jsonb("annotation").$type<Annotation>(),
    parentId: uuid("parent_id").references((): AnyPgColumn => approvalComments.id, { onDelete: "cascade" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("approval_comments_variation_idx").on(t.variationId, t.createdAt)],
);
