# Database Design

PostgreSQL 15+ (production) · PGlite (local/test) · Drizzle ORM · migrations in `drizzle/`.

Conventions
- PK: `id uuid DEFAULT gen_random_uuid()`.
- Timestamps: `created_at`, `updated_at timestamptz` (UTC). Soft delete: `deleted_at timestamptz NULL` where noted (**SD**).
- Tenant keys: every tenant row has `organization_id`; company-scoped rows also have `company_id`. Composite indexes start with the tenant key.
- Enumerations are `text` + `CHECK` (easier to evolve than PG enums).
- Secrets columns are AES-256-GCM ciphertext (`*_encrypted text`), never plaintext.
- `is_demo boolean` on top-level business entities so demo data is always identifiable.

Status: **✅ migrated (P1)** · ⏳ planned (phase).

---

## 1. ER diagram

```mermaid
erDiagram
  organizations ||--o{ users : has
  organizations ||--o{ companies : owns
  organizations ||--o{ roles : defines
  users ||--o{ sessions : has
  users ||--o{ user_roles : assigned
  roles ||--o{ user_roles : granted
  roles ||--o{ role_permissions : contains
  permissions ||--o{ role_permissions : in
  companies ||--o{ user_roles : "scopes (optional)"
  companies ||--o{ company_members : has
  users ||--o{ company_members : member
  companies ||--|| company_brand_guidelines : brand
  organizations ||--o{ invitations : issues
  organizations ||--o{ audit_logs : records
  users ||--o{ notifications : receives

  organizations ||--o{ meta_connections : "P2"
  meta_connections ||--o{ meta_business_accounts : "P2"
  meta_business_accounts ||--o{ meta_ad_accounts : "P2"
  companies ||--o{ meta_ad_accounts : "linked P2"
  companies ||--o{ facebook_pages : "P2"
  companies ||--o{ instagram_accounts : "P2"
  meta_ad_accounts ||--o{ campaigns : "P2"
  campaigns ||--o{ ad_sets : "P2"
  ad_sets ||--o{ ads : "P2"
  ads }o--|| ad_creatives : uses
  ads ||--o{ tracking_parameters : "P6"

  ai_providers ||--o{ ai_models : "P3"
  organizations ||--o{ ai_api_configurations : "P3"
  ai_providers ||--o{ ai_api_configurations : "P3"

  creative_requests ||--o{ creative_request_companies : "P4"
  companies ||--o{ creative_request_companies : "P4"
  creative_request_companies ||--o{ creative_variations : "P4"
  creative_variations ||--o{ creative_versions : "P4"
  creative_versions ||--o{ creative_assets : "P4"
  creative_variations ||--o{ ai_generation_jobs : "P4"
  media_library ||--o{ creative_assets : "P4"
  creative_variations ||--o{ approval_assignments : "P5"
  creative_versions ||--o{ creative_approvals : "P5"
  creative_approvals ||--o{ approval_comments : "P5"
  creative_variations ||--o{ ad_creatives : "P6"

  organizations ||--o{ automation_workflows : "P8"
  automation_workflows ||--o{ automation_runs : "P8"
  companies ||--o{ reporting_snapshots : "P7"
```

---

## 2. Phase 1 tables (✅ migrated)

### organizations
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| name | text NOT NULL | |
| slug | text UNIQUE NOT NULL | |
| settings | jsonb DEFAULT '{}' | |
| created_at / updated_at | timestamptz | |

### users  (SD)
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK→organizations ON DELETE CASCADE | |
| email | text NOT NULL | stored lower-case; UNIQUE(email) globally |
| name | text NOT NULL | |
| avatar_url | text | |
| password_hash | text | NULL until invite accepted |
| status | text CHECK in (`active`,`invited`,`deactivated`) | |
| last_login_at | timestamptz | |
| failed_login_count | int DEFAULT 0 | lockout support |
| locked_until | timestamptz | |
| deleted_at, created_at, updated_at | timestamptz | |
Index: `(organization_id, status)`.

### sessions
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK→users CASCADE | |
| token_hash | text UNIQUE NOT NULL | SHA-256 of cookie token |
| expires_at | timestamptz NOT NULL | |
| last_seen_at | timestamptz | |
| ip_address, user_agent | text | |
| created_at | timestamptz | |
Index: `(user_id)`, `(expires_at)`.

### roles
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK CASCADE | |
| key | text NOT NULL | e.g. `super_admin`, custom slug |
| name, description | text | |
| is_system | bool DEFAULT false | system roles can't be deleted/renamed |
| rank | int | display order / hierarchy hint |
Unique: `(organization_id, key)`.

### permissions
Static catalogue, synced from code (`src/server/modules/rbac/permissions.ts`) at migrate/seed time.
| col | type |
|---|---|
| key | text PK (e.g. `companies.manage`) |
| category | text |
| description | text |

### role_permissions
PK `(role_id, permission_key)`; FKs CASCADE.

### user_roles
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK CASCADE | |
| role_id | uuid FK CASCADE | |
| company_id | uuid FK→companies CASCADE NULL | NULL = org-wide |
| created_at | timestamptz | |
Unique: `(user_id, role_id, company_id)` with `NULLS NOT DISTINCT`. Index `(user_id)`.

### companies  (SD)
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK CASCADE | |
| name | text NOT NULL | |
| dba_name | text | |
| slug | text NOT NULL | UNIQUE(organization_id, slug) |
| logo_key | text | storage object key |
| website | text | |
| industry | text | |
| description | text | |
| target_audience | text | |
| service_area | text | |
| primary_contact_name / _email / _phone | text | |
| facebook_page_id | text | manual entry until P2 sync |
| instagram_account_id | text | |
| meta_business_id | text | |
| meta_ad_account_id | text | |
| advertising_objectives | text[] | |
| ad_preferences | jsonb | |
| preferred_ai_provider | text | provider key (P3 FK) |
| status | text CHECK in (`active`,`inactive`) | |
| is_demo | bool DEFAULT false | |
| created_by | uuid FK→users SET NULL | |
| deleted_at, created_at, updated_at | timestamptz | |
Index: `(organization_id, status)`, `(organization_id, name)`.

### company_brand_guidelines
1:1 with company (`company_id` UNIQUE).
| col | type |
|---|---|
| id | uuid PK |
| company_id | uuid FK CASCADE UNIQUE |
| organization_id | uuid FK |
| primary_color, secondary_color, accent_color | text (`#RRGGBB` CHECK) |
| fonts | text |
| tone_of_voice | text |
| guidelines | text |
| disclaimers | text |
| compliance_rules | text |
| do_not_use | text |
| updated_by | uuid FK users |
| updated_at | timestamptz |

### company_members
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK | |
| company_id | uuid FK CASCADE | |
| user_id | uuid FK CASCADE | |
| is_approver | bool DEFAULT false | receives approval assignments (P5) |
| assigned_by | uuid FK users SET NULL | |
| created_at | timestamptz | |
Unique `(company_id, user_id)`; index `(user_id)`.

### invitations
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK | |
| user_id | uuid FK CASCADE | invited (pending) user |
| token_hash | text UNIQUE | SHA-256 |
| expires_at | timestamptz | 7 days |
| accepted_at | timestamptz | |
| invited_by | uuid FK users SET NULL | |
| created_at | timestamptz | |

### audit_logs  (append-only)
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK | |
| company_id | uuid NULL | no FK → survives company deletion |
| user_id | uuid NULL | actor (no FK, survives user deletion) |
| actor_email | text | denormalised snapshot |
| action | text | e.g. `company.update` |
| entity_type | text | |
| entity_id | text | |
| previous_value / new_value | jsonb | secrets redacted |
| status | text CHECK in (`success`,`failure`) | |
| ip_address, user_agent | text | |
| created_at | timestamptz | |
Index: `(organization_id, created_at DESC)`, `(organization_id, company_id, created_at DESC)`, `(entity_type, entity_id)`.

### notifications
| col | type | notes |
|---|---|---|
| id | uuid PK | |
| organization_id | uuid FK | |
| user_id | uuid FK CASCADE | recipient |
| company_id | uuid NULL FK SET NULL | |
| type | text | e.g. `member.assigned_company` |
| title, body | text | |
| link | text | relative URL only |
| read_at | timestamptz | |
| created_at | timestamptz | |
Index: `(user_id, read_at, created_at DESC)`.

---

## 3. Planned tables

### P2 — Meta ✅ (migration 0001, see `src/server/db/schema/meta.ts`)
- **meta_connections**: organization_id, connected_by, connection_type (`user`|`system_user`), meta_user_id (UNIQUE per org), meta_user_name, access_token_encrypted (AES-GCM, AAD=org), token_last4, token_expires_at, scopes[], declined_scopes[], status (`active`|`expired`|`revoked`|`error`), last_error, last_synced_at.
- **meta_oauth_states**: organization_id, user_id, state_hash UNIQUE, expires_at (10 min, single use).
- **meta_business_accounts**: connection_id, meta_business_id (UNIQUE per org), name, verification_status.
- **meta_ad_accounts**: connection_id, company_id NULL (link), act_id `act_…` (UNIQUE per org), name, meta_business_id, currency, timezone_name, account_status, disable_reason, amount_spent (minor), capabilities jsonb, last_synced_at, last_error.
- **facebook_pages**: connection_id, company_id NULL, page_id (UNIQUE per org), name, category, picture_url, tasks[]. *(No page tokens stored — ads use the user/system-user token.)*
- **instagram_accounts**: connection_id, company_id NULL, ig_user_id (UNIQUE per org), username, page_id.
- **campaigns**: company_id (denormalised from ad account), ad_account_id, meta_campaign_id (UNIQUE per org), name, objective, status, effective_status, buying_type, daily/lifetime_budget (minor), special_ad_categories[], start/stop_time, meta_created/updated_time, raw jsonb, last_synced_at, created_by.
- **ad_sets**: … campaign_id, meta_campaign_id, meta_ad_set_id (UNIQUE per org), budgets, optimization_goal, billing_event, bid_strategy, bid_amount, targeting jsonb, promoted_object jsonb, start/end_time, raw.
- **ads**: … ad_set_id, meta_ad_set_id, meta_ad_id (UNIQUE per org), meta_creative_id, status, effective_status, published_by, published_at, raw.
- **ad_creatives**: meta_creative_id (UNIQUE per org), name, format, object_story_spec jsonb, thumbnail_url, creative_variation_id (P6).
- **reporting_snapshots**: level (`account`|`campaign`|`adset`|`ad`), entity_meta_id, day, metrics jsonb {spend, impressions, reach, clicks, linkClicks, leads, conversions, videoViews}; UNIQUE(org, level, entity, day).
- **meta_action_confirmations**: user_id, token_hash UNIQUE, action, payload_hash (sha256 of canonical JSON), summary jsonb, expires_at, used_at.

When an ad account is (re)linked to a company, `company_id` is propagated to its campaigns, ad sets, ads, creatives and snapshots so company-scoped queries stay index-friendly.

### P3 — AI ✅ (migration 0002, see `src/server/db/schema/ai.ts`)
Provider catalogue (`openai`, `anthropic`, `gemini`) is code (`providers/registry.ts`), not a table.
- **ai_provider_configs** (= ai_api_configurations): organization_id, provider_key (CHECK), api_key_encrypted (AES-GCM, AAD = org+provider), api_key_last4, is_enabled, is_default, default_models jsonb {text, image, analysis}, limits jsonb {monthlyBudgetUsd, requestsPerMinute}, status (`untested`|`ok`|`error`), last_tested_at, last_error, created_by. UNIQUE(organization_id, provider_key).
- **ai_models**: organization_id, provider_key, model_id, display_name, capabilities[] (`text`|`image`|`analysis`), input_price_per_m, output_price_per_m, image_price (USD, nullable), is_enabled, discovered_at. UNIQUE(org, provider, model_id).
- **ai_generation_jobs**: organization_id, company_id, created_by, job_type (`ai.ad_copy`|`ai.image`, extensible), provider_key, model, status (`pending`|`queued`|`processing`|`completed`|`failed`|`cancelled`), attempts, max_attempts, run_after, locked_at, locked_by, input jsonb, output jsonb, error, idempotency_key UNIQUE, started_at, finished_at. Index (status, run_after) for claiming.
- **ai_usage_records**: organization_id, company_id, user_id, job_id, provider_key, model, task_type, input_tokens, output_tokens, images, cost_usd (nullable = unpriced), latency_ms, status (`success`|`failure`|`refused`), created_at. Index (org, provider, created_at) for budget/rpm checks.

### P4 — Creative Studio ✅ (migration 0003, see `src/server/db/schema/creatives.ts`)
- **creative_requests**: organization_id, title, prompt, options jsonb (`CreativeOptions`: creativeType, styles[], customStyle, sizes[{key,width,height}], variations, cards, objective, destinationUrl, quality, useBrandGuidelines, overlayLogo, textInImage, autoCompliance, submitForApproval, sourceMediaId, sourceVariationId), text/image provider_key + model (resolved at creation), state (`active`|`cancelled` — progress is *derived* from companies + variations), notified_at (one completion notification), created_by. Index (org, created_at DESC).
- **creative_request_companies**: organization_id, request_id, company_id, adapted_prompt, status (generation statuses), error, job_id. UNIQUE(request_id, company_id).
- **creative_variations** (= a creative): organization_id, company_id, request_id, request_company_id, variation_no, creative_type, title, headline, primary_text, description, cta, destination_url, notes, image_prompt, cards jsonb (carousel), brand_snapshot jsonb, generation_status, generation_error, image_job_id, approval_status (`draft`,`pending`,`approved`,`rejected`,`revision_requested`), assigned_approver_id, current_version_no, compliance jsonb {ai, manual} (each tagged with the version checked), text/image provider + model, created_by, deleted_at (SD). Indexes (org, company, created_at DESC), (request_id), (assigned_approver_id, approval_status). Current copy is denormalised from the current version for fast lists.
- **creative_versions**: organization_id, variation_id, version_no, content jsonb (full copy snapshot incl. cards + image prompt), change_note, created_by, created_at. UNIQUE(variation_id, version_no). Immutable.
- **creative_assets**: organization_id, variation_id, version_id, media_id (FK **RESTRICT**), role (`primary`|`card_1`…`card_10`), size_key, width, height. UNIQUE(version_id, role, size_key). Each version owns its full asset set, so restoring a version restores its images.
- **media_library**: organization_id, company_id, campaign_id NULL, storage_key (never returned by APIs), filename, title, notes, mime_type, size_bytes, width, height, duration_ms, kind (`image`,`video`), source (`ai_generated`,`uploaded`), tags text[] (GIN index), checksum (SHA-256), root_id + version_no (media versioning), ai_job_id, uploaded_by, deleted_at (SD). Lists show only the latest live version of each item.
- **creative_prompts**: organization_id, title, prompt, created_by (saved prompts).
- Jobs reuse **ai_generation_jobs** with internal types `creative.company`, `creative.image`, `creative.compliance`.

### P5 — Approvals ✅ (migration 0004, see `src/server/db/schema/creatives.ts`)
- **creative_variations** (+ columns): submitted_at, submitted_by, approved_version_no (kept after later edits), approved_at, approved_by.
- **users** (+ column): email_notifications boolean DEFAULT true (opt-out for email copies).
- **approval_assignments**: organization_id, company_id, variation_id, assignee_id, assigned_by, status (`pending`|`approved`|`rejected`|`revision_requested`|`closed`), message, due_at, assigned_at, decided_at, reminded_at / escalated_at (0009: "due soon" reminder and overdue escalation sent; reset on re-assignment). UNIQUE(variation_id, assignee_id) — one row per reviewer, reopened each round. Indexes (assignee_id, status) for "my queue", (status, due_at) for the deadline scan.
- **creative_approvals** (approval history, append-only): organization_id, company_id, variation_id, version_no, event (`submitted`|`approved`|`rejected`|`revision_requested`|`revision_uploaded`|`reapproval_required`|`assignment_removed`), actor_id, actor_name (snapshot), feedback, details jsonb, created_at. Indexes (variation_id, created_at), (org, created_at DESC).
- **approval_comments**: organization_id, company_id, variation_id, version_no, author_id, author_name, body, annotation jsonb {mediaId, x, y, w, h as 0–1 fractions}, parent_id (replies), resolved_at, resolved_by, deleted_at (author soft delete), timestamps.
- Rules (service layer, tested): decisions only from `pending`, only on the current version (conditional UPDATE guards concurrent decisions); any new version of an approved creative → pending + `reapproval_required`; of a revision-requested creative → pending + `revision_uploaded`; assignments reopened in both cases. ⏳ DB trigger enforcement not built (deferred after Phase 9; the service-layer rules are tested).
- Email copies use the job queue (`ai_generation_jobs`, type `email.send`, payload AES-GCM encrypted, wiped after delivery).

### P6 — Ad publishing ✅ (migration 0005, see `src/server/db/schema/publishing.ts`)
- **tracking_parameters**: organization_id, company_id NULL (= org-wide), name, params jsonb `[{key, value}]` (values may use Meta macros like `{{campaign.name}}`), is_default (one per scope), created_by.
- **ad_drafts**: organization_id, company_id, creative_variation_id, creative_version_no (the approved version, re-checked at publish), ad_account_id, page_id, instagram_account_id, campaign_mode (`existing`|`new`) + campaign_id | new_campaign jsonb, ad_set_mode + ad_set_id | new_ad_set jsonb, ad jsonb {name, format single_image|carousel, primaryText, headline, description, cta, link, urlTags, trackingTemplateId, feedMediaId, storyMediaId}, status (`draft`|`publishing`|`published`|`failed`), progress jsonb {campaignId, adSetId, imageHashes{actId:mediaId→hash}, metaCreativeId, metaAdId, adId} (resume point), validation jsonb {issues[], checkedAt}, last_error, published_ad_id, published_at/by, created_by, updated_by, deleted_at. Indexes (org, company, updated_at DESC), (creative_variation_id).
- **ad_creatives** (+ column): creative_version_no — with creative_variation_id links every Meta creative back to the approved creative version it came from (powers "Published" media filter and published-ad counts).

### P7 — Analytics ✅ (migration 0006, see `src/server/db/schema/analytics.ts`)
- **reporting_snapshots** (existing, P2): now also filled at `level = 'ad'` (daily, per ad) besides `account` and `campaign`. `metrics` gains optional `engagement` (post_engagement actions) and `conversionValue` (purchase action_values, for ROAS); rows synced before P7 simply lack them (treated as 0).
- **insight_breakdowns**: organization_id, company_id, ad_account_id, campaign_meta_id, day, platform (`publisher_platform`), position (`platform_position`), metrics jsonb, fetched_at. UNIQUE(org, campaign_meta_id, day, platform, position); index (org, company, day). Powers platform/placement filters and breakdowns.
- Derived metrics (CTR, CPC, CPM, CPL, cost per conversion, conversion rate, frequency, ROAS) are computed at query time, never stored. Money is always grouped by account currency.

### P8 — Automation ✅ (migration 0007, see `src/server/db/schema/automation.ts`)
- **automation_workflows**: organization_id, company_id NULL (= every company in the owner's scope), name, description, template_key, trigger jsonb (`{type:event, event}` | `{type:schedule, schedule{frequency daily|weekly|monthly, hour, weekday?, dayOfMonth?}}` | `{type:manual}`), actions jsonb `[{type, params}]`, is_enabled, allows_spend_changes bool DEFAULT false + spend_enabled_by / spend_enabled_at (set only by an authorised user; reset when behaviour or owner changes), next_run_at (schedules, UTC), last_run_at, owner_id (runs execute with this user's current permissions), created_by, deleted_at (soft delete). Indexes (org, is_enabled), (next_run_at).
- **automation_runs**: organization_id, workflow_id, company_id, trigger_type (event|schedule|manual), trigger_payload jsonb, status CHECK (`queued|running|succeeded|partial|failed|skipped`), steps jsonb `[{type, status, message, output?, startedAt, finishedAt}]`, artifacts jsonb `[{key, filename, mimeType}]` (served through an access-checked route), error, triggered_by, started_at, finished_at, created_at. Indexes (workflow, created_at DESC), (org, created_at DESC).
- **automation_recommendations**: organization_id, company_id, workflow_id, run_id, source (`rule`|`ai`), kind (`pause_ad|pause_campaign|budget_decrease|budget_increase|refresh_creative|investigate`), level, target_id (local campaign/ad set/ad id; NULL for AI suggestions), target_name, params jsonb (e.g. current/new daily budget), rationale, metrics jsonb, status CHECK (`open|applied|dismissed|expired|failed`), auto_applied, result_message, decided_by, decided_at, expires_at (7 days), created_at. Index (org, status, created_at DESC).

### P9 — Security hardening ✅ (migration 0008, see `src/server/db/schema/security.ts`)
- **secret_vault** (Row-Level Security, `ENABLE` + `FORCE`): organization_id, owner_type (`meta_connection|ai_provider|user_mfa|user_mfa_pending`), owner_id, ciphertext (AES-256-GCM, AAD bound to org + owner), created_at, updated_at. UNIQUE(owner_type, owner_id); index (org). Policy `secret_vault_org_isolation`: rows visible/writable only when `current_setting('app.org_id', true)` equals the row's organization — set per transaction by `withOrgScope()` (`src/server/security/vault.ts`). Holds Meta tokens, AI provider keys and TOTP seeds; the migration moved the existing ciphertexts here unchanged and **dropped** `meta_connections.access_token_encrypted` and `ai_provider_configs.api_key_encrypted`.
- **mfa_recovery_codes**: user_id, code_hash (HMAC with SESSION_SECRET), used_at, created_at. Ten per enrolment; regenerating replaces them.
- **password_reset_tokens**: organization_id, user_id, token_hash UNIQUE, expires_at (60 min), used_at, requested_ip, created_at. A new request deletes earlier unused tokens.
- **rate_limit_buckets**: (key, window_start) PK, count, expires_at — fixed-window counters shared by all app instances (`RATE_LIMIT_STORE=database`); purged by the worker.
- **system_heartbeats**: name PK (`worker`), last_seen_at, info jsonb — read by `/api/health/ready`.
- **users** (+ columns): mfa_enabled_at, mfa_last_step (replay protection), mfa_failed_count, password_changed_at.
- **sessions** (+ column): mfa_state CHECK (`none|verified|pending|enroll_required`). Pending (10 min) and enroll_required (30 min) sessions are short-lived, never extended and only accepted by the endpoints that finish signing in.
- **Database role:** the app (and migrations) must connect as an ordinary role — not a superuser and without BYPASSRLS — or RLS is silently skipped. `rlsStatus()` checks this at startup and in `/api/health/ready`. Local PGlite switches to a non-superuser `apex_app` role after migrating, so dev and tests run under RLS too.

---

## 4. Migrations

| # | File | Phase | Content |
|---|------|-------|---------|
| 0000 | `drizzle/0000_init.sql` | P1 | organizations, users, sessions, roles, permissions, role_permissions, user_roles, companies, company_brand_guidelines, company_members, invitations, audit_logs, notifications |
| 0001 | `drizzle/0001_meta_integration.sql` | P2 | meta_connections, meta_oauth_states, meta_business_accounts, meta_ad_accounts, facebook_pages, instagram_accounts, campaigns, ad_sets, ads, ad_creatives, reporting_snapshots, meta_action_confirmations |
| 0002 | `drizzle/0002_ai_integrations.sql` | P3 | ai_provider_configs, ai_models, ai_generation_jobs, ai_usage_records |
| 0003 | `drizzle/0003_creative_studio.sql` | P4 | media_library, creative_requests, creative_request_companies, creative_variations, creative_versions, creative_assets, creative_prompts |
| 0004 | `drizzle/0004_approval_workflow.sql` | P5 | approval_assignments, creative_approvals, approval_comments; creative_variations approval columns; users.email_notifications |
| 0005 | `drizzle/0005_ad_publishing.sql` | P6 | tracking_parameters, ad_drafts; ad_creatives.creative_version_no |
| 0006 | `drizzle/0006_analytics.sql` | P7 | insight_breakdowns |
| 0007 | `drizzle/0007_automation.sql` | P8 | automation_workflows, automation_runs, automation_recommendations |
| 0008 | `drizzle/0008_security_hardening.sql` | P9 | secret_vault (+ data move + RLS policy), mfa_recovery_codes, password_reset_tokens, rate_limit_buckets, system_heartbeats; users MFA columns; sessions.mfa_state; drops the old encrypted-secret columns |
| 0009 | `drizzle/0009_maintenance_and_performance.sql` | post-P9 | approval_assignments.reminded_at / escalated_at + index (status, due_at); reporting_snapshots index (organization_id, level, day) |
| 0010 | `drizzle/0010_self_signup.sql` | post-P9 | users_status_chk allows `pending` (self sign-up awaiting approval) |
| 0011 | `drizzle/0011_email_change_leonardo.sql` | post-P9 | email_change_tokens (user_id, new_email, token_hash, expires_at 24 h, used_at) — pending sign-in email changes; ai_provider_configs.provider_key check allows `leonardo` |
| 0012 | `drizzle/0012_smtp_settings.sql` | post-P9 | secret_vault.owner_type check allows `email_smtp` (SMTP password, owner_id = organization id). Non-secret SMTP fields live in `organizations.settings.email` (`{enabled, host, port, security, username, fromEmail, fromName, replyTo, updatedAt, lastTest}`) |

Commands: `npm run db:generate` (diff schema → new SQL file), `npm run db:migrate` (apply). Never edit an applied migration; add a new one.
Permission catalogue and system roles are **synced idempotently** on migrate (`scripts/migrate.ts` → `syncPermissions()`), so adding a permission in code doesn't need hand-written SQL.
