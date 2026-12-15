# Task Tracker & Development Roadmap

Reference: `PROJECT_REQUIREMENTS.md` (spec) · `ARCHITECTURE.md` · `DATABASE_DESIGN.md` · `API_SPECIFICATION.md` · `SECURITY.md` · `SETUP.md`

Legend: ✅ done (implemented **and** tested) · 🟡 partial · ⬜ not started · ⛔ blocked on external input

_Last updated: 2026-11-24 — Post-roadmap backlog: approval due-date reminders/escalation, media purge, query benchmark + index (160 tests pass). Phase 9 (security hardening & deployment) code complete: MFA, password reset, RLS secret vault, nonce CSP, shared rate limits, error monitoring, security-review fixes, Docker/CI/runbooks. 156 tests pass; browser-checked on seeded fake data. Docker/CI not executed here; live verification of Meta/AI/S3/email still pending credentials._

---

## Roadmap

| Phase | Scope | Status | External prerequisites |
|---|---|---|---|
| 0 | Requirements analysis, architecture, docs | ✅ | — |
| 1 | Foundation: project setup, DB, auth, tenancy, RBAC, companies, team, navigation, dashboard framework | ✅ | — |
| 2 | Meta integration: OAuth, business/ad accounts, campaigns/ad sets/ads sync, previews, publishing (PAUSED), error handling | 🟡 code ✅ · live ⛔ | Meta App ID/Secret; App Review (`ads_management`, `ads_read`, `business_management`, `pages_*`, `instagram_*`); Business Verification |
| 3 | AI providers: adapters (OpenAI, Anthropic, Gemini), encrypted keys, model config, text gen, prompt enhancement, creative analysis; background job queue + worker | 🟡 code ✅ · live ⛔ | Provider API keys (no Redis needed) |
| 4 | AI Creative Studio: multi-company bulk generation, sizes/variations, branding, generation queue, media library, S3 storage, compliance checks | 🟡 code ✅ · live ⛔ | AI keys (image-capable model); S3/R2 bucket for production |
| 5 | Approval workflow: assignments, approve/reject/revise, comments/annotations, versions, notifications (+ optional email) | ✅ (email live ⛔) | SMTP or Resend account (optional) |
| 6 | Advertising workflow: approved creative → campaign/ad set selection or creation → preview → validation → draft → confirmed publish | 🟡 code ✅ · live ⛔ | Meta token + linked ad account/Page (sandbox account recommended) |
| 7 | Analytics: insights sync, company/campaign/creative/consolidated reports, CSV/PDF, AI analytics assistant | 🟡 code ✅ · live ⛔ | Meta token (real insights); AI key with an analysis model |
| 8 | Automation engine: workflows A–E, schedules, run history, recommendations, guarded auto-apply | 🟡 code ✅ · live ⛔ | Meta token (live sync/pauses); AI key (optional summaries) |
| 9 | Security hardening (security review, MFA, RLS secret vault, nonce CSP), monitoring, backups, production deployment | 🟡 code ✅ · deploy ⛔ | Docker/CI host, managed Postgres, S3 bucket, optional Sentry DSN |

---

## Phase 0 — Architecture & documentation ✅
- [x] Analyse all requirements
- [x] Technical architecture + ADRs (`ARCHITECTURE.md`)
- [x] Integration limitations documented (Meta app review, token lifetimes, rate limits, AI API access, previews)
- [x] Database design + ER diagram, all phases (`DATABASE_DESIGN.md`)
- [x] API structure, implemented + planned (`API_SPECIFICATION.md`)
- [x] Security plan (`SECURITY.md`)
- [x] Setup & deployment guide (`SETUP.md`)
- [x] Navigation & screen designs, cost estimate, testing strategy, deployment architecture (`ARCHITECTURE.md` §4, §7, §8)

## Phase 1 — Foundation ✅

### Project setup
- [x] Next.js 16 (App Router) + React 19 + TypeScript strict + Tailwind v4 + shadcn-style components (Radix) + Recharts
- [x] Validated environment config (`src/server/config/env.ts`), `.env.example`, `npm run gen:secrets`
- [x] Security headers & CSP (`next.config.ts`), proxy route guard (`src/proxy.ts`)
- [x] Production build passes (`npm run build`)

### Database
- [x] Drizzle schema: organizations, users, sessions, invitations, roles, permissions, role_permissions, user_roles (company-scoped), companies (soft delete), company_brand_guidelines, company_members, audit_logs, notifications
- [x] Migration `drizzle/0000_init.sql` (CHECK constraints, unique/NULLS NOT DISTINCT, indexes)
- [x] Dual driver: PostgreSQL (`DATABASE_URL`) / PGlite (dev, auto-migrate) / in-memory PGlite (tests)
- [x] Permission catalogue + 8 system roles synced idempotently on migrate

### Authentication
- [x] First-run organization setup (one-time, race-safe)
- [x] Login / logout, scrypt hashing, generic errors, timing equalisation
- [x] DB sessions (HMAC-hashed tokens), sliding expiry, revocation on deactivation
- [x] Account lockout + IP rate limiting
- [x] Invitations: one-time hashed links, accept page, resend/invalidate

### Tenant isolation, roles & permissions
- [x] Single authorization choke point (`authorize`, `authorizeCompany`, `authorizeAnywhere`)
- [x] Company visibility: membership or `companies.access_all`; 404 for out-of-scope ids
- [x] 25 granular permissions, 8 default roles, custom roles (create/edit/delete; system roles immutable)
- [x] Company-scoped role assignments; org-level permissions ignored in company scope
- [x] Privilege-escalation guard; last-Super-Admin protection

### Company management
- [x] List (search, status filter, pagination), create, edit (true PATCH semantics), deactivate/reactivate, soft delete with name confirmation
- [x] All profile fields from §4 incl. Meta IDs (format-validated), objectives, preferred AI provider
- [x] Brand guidelines (colors, fonts, tone, guidelines, disclaimers, compliance rules, do-not-use)
- [x] Logo upload (magic-byte validation, 2 MB, no SVG) served via authenticated route
- [x] Company dashboard tab (team count, activity; ad metrics shown as "available after Phase 2")
- [x] Members tab: assign/unassign, approver flag, company-specific roles

### Team management
- [x] Members list (search/status/company filters), invite with roles + company assignments
- [x] Member detail: edit name & roles, deactivate/reactivate, regenerate invite, assigned companies, recent actions
- [x] In-app notifications on company assignment & role change

### Navigation & dashboard framework
- [x] App shell: sidebar (15 modules, permission-filtered, phase badges), top bar, company selector (validated cookie), global search, notifications bell, light/dark/system theme, user menu, mobile drawer
- [x] Overview dashboard: real KPIs (companies, members), activity chart (real audit data), recent activity, integration health; unavailable metrics explicitly labelled (no fake data)
- [x] Settings: roles table + permission matrix + custom role editor
- [x] Audit Logs page (filters, pagination, diffs)
- [x] Notifications page (mark one/all read)
- [x] Honest "Scheduled for Phase N" pages for the 9 later modules with scope & prerequisites

### Testing (44 automated tests, all passing)
- [x] `tests/security.test.ts` — hashing, AES-GCM tamper/AAD, tokens, redaction, upload sniffing
- [x] `tests/auth.test.ts` — setup once, login, lockout, sessions, deactivation, invitations
- [x] `tests/tenancy-rbac.test.ts` — cross-org & cross-company isolation, scoped roles, escalation, custom roles
- [x] `tests/companies.test.ts` — CRUD, validation, PATCH semantics, audit diffs, soft delete, brand, logos, membership, notifications
- [x] `tests/api.test.ts` — 401, CSRF, 422/400, 404, rate limiting, cookie flags, session lifecycle, health
- [x] Manual browser verification: setup → dashboard → create company (incl. validation error) → brand save → invite member → audit log → settings; mobile (375px) + dark mode

## Phase 2 — Meta integration 🟡 (code complete & tested with a mocked Graph API; not yet exercised against live Meta)

### Data & infrastructure
- [x] Migration `drizzle/0001_meta_integration.sql`: meta_connections, meta_oauth_states, meta_business_accounts, meta_ad_accounts, facebook_pages, instagram_accounts, campaigns, ad_sets, ads, ad_creatives, reporting_snapshots, meta_action_confirmations
- [x] `MetaClient`: versioned base URL (default **v26.0**, configurable), Bearer token in header (never in URLs), `appsecret_proof`, typed `MetaApiError` (token / rate-limit / permission classes), GET-only retries with backoff, cursor pagination with caps, usage-header capture
- [x] Meta errors mapped to user-facing errors with Meta's `error_user_msg` and `fbtrace_id`; token errors mark the connection `expired`

### Connections
- [x] Facebook Login OAuth: single-use, user-bound `state`; code → short-lived → long-lived token exchange; granted/declined permission capture; optional Login for Business `config_id`
- [x] System User token connection (validated with `/me`, `/me/permissions`, `debug_token` when app configured)
- [x] Tokens AES-256-GCM encrypted (AAD = org id); APIs expose only last 4 chars, expiry and missing permissions
- [x] Disconnect: revokes app permissions (OAuth users), destroys token, keeps synced history
- [x] Reauthorize flow; expiring-soon (< 7 days) indicator

### Assets & sync
- [x] Discover businesses, ad accounts, Pages, Instagram professional accounts
- [x] Auto-link assets to companies whose profile records the matching Meta ID; manual link/unlink per asset
- [x] Ad-account access inherits company access (members only see their companies' accounts; unlinked → admins only; 404 out of scope)
- [x] Sync campaigns, ad sets, ads + 30 days of daily account- and campaign-level insights (spend, impressions, reach, clicks, link clicks, leads, conversions, video views)

### Management & publishing
- [x] Create campaign (PAUSED; ODAX objectives; Special Ad Categories; campaign budget or ad-set budgets with `is_adset_budget_sharing_enabled`)
- [x] Create ad set (PAUSED; budget, optimization goal, billing, bid strategy, schedule, geo/age/gender/interests, Advantage+ audience flag, automatic or manual placements, promoted object for leads/pixels; Special Ad Category targeting restrictions enforced)
- [x] Create ad = upload image (`adimages`) or image URL → creative (`object_story_spec`, Page + optional Instagram identity, headline, primary text, description, CTA, URL tags) → ad (PAUSED)
- [x] Pause / archive / rename / duplicate (copies created PAUSED) for campaigns, ad sets, ads
- [x] **Publish guard:** activation and budget changes return a one-time confirmation token bound to user + action + exact payload hash (10-min TTL, single use); UI shows the change + spend warning and requires explicit acknowledgement
- [x] Permission gates: `campaigns.create`, `campaigns.edit`, `campaigns.publish` (activate), `budgets.manage` (any budget), `data.export`
- [x] Ad previews via `/{creative}/previews` for 7 placements; only `https://*.facebook.com` iframe sources accepted, sandboxed iframe
- [x] Every write audited (success and failure)

### UI
- [x] Meta Integrations: config status (missing env vars, API version, redirect URI, scopes), connect with Facebook, add System User token, connections table, ad accounts / Pages / Instagram with company linking and per-account sync
- [x] Meta Ads Manager: ad-account picker (respects company selector), campaign / ad set / ad tabs with drill-down, status, budgets, 30-day metrics, row actions, create dialogs, preview dialog, stale-connection banner
- [x] Campaign Management: cross-company table with filters (company, account, status, objective, 7/30/90 days), CTR/CPC/CPM/CPL, CSV export (formula-injection safe)
- [x] Dashboards (overview + company) now show real Meta metrics and a spend/leads chart; money is never summed across currencies

### Testing
- [x] `tests/meta.test.ts` (20 tests) against an in-memory fake Graph API that records every outbound request — 64 tests total, all passing
- [x] Browser check on an isolated seeded database: dashboard metrics & chart, Meta Integrations, Meta Ads Manager (activation confirmation dialog, create dialog), Campaign Management. Found and fixed a locale hydration mismatch and a theme-script warning.
- [ ] ⛔ **Live verification against real Meta** — needs a Meta app (App ID/Secret) or a System User token with a sandbox/test ad account

### Phase 2 limitations
- **Not yet run against live Meta.** Request/response shapes follow Meta's documented API but are verified only against the fake. Expect small fixes on first live run (e.g. new required fields in newer API versions).
- **Sync runs inline** in the request (bounded pagination, ≤100 objects × 20 pages per type); no scheduled sync until the Phase 3 worker. Large accounts may hit the cap (reported as `truncated`).
- **Insights are account + campaign level, daily, last 30 days (configurable to 90).** Ad set / ad level, breakdowns (placement, platform, age) and attribution settings come with Phase 7 analytics.
- **Ad formats:** single-image link ads are built end-to-end. Video, carousel, lead-form creation and catalog ads are designed but not built (Phase 6 extends the creative builder). Existing ads of any format sync and can be paused, activated and duplicated.
- **Interest targeting** takes Meta interest IDs; there's no interest search UI yet.
- **Currency:** budgets are entered in major units and converted with Meta's currency offset (zero-decimal currencies handled). Mixed-currency totals are shown as unavailable rather than summed.
- **Ads created here record `published_by`;** "Published ads" counts only those.

## Phase 3 — AI integrations 🟡 (code complete & tested with mocked provider APIs; no live provider calls yet)

### Providers & configuration
- [x] Migration `drizzle/0002_ai_integrations.sql`: ai_provider_configs, ai_models, ai_generation_jobs, ai_usage_records
- [x] Adapter interface (`listModels`, `generateText`, `generateJson`, `generateImage`) + registry; new providers = one adapter file
- [x] **Anthropic** via official `@anthropic-ai/sdk` 1.12: suggested default `claude-opus-5-5`; quality → `output_config.effort` (only on models that support it); no sampling params; structured outputs (`output_config.format` json_schema); server-side refusal fallback (`fallbacks: "default"`) on supported models; `stop_reason: "refusal"` handled; typed SDK errors mapped
- [x] **OpenAI** via REST: chat completions with strict `json_schema`, image generation (`/v1/images/generations`), model discovery
- [x] **Gemini** via REST: `generateContent` (JSON mode + validation), image output via response modalities on image-capable models, model discovery; key in header
- [x] Model IDs for OpenAI/Gemini discovered from the account (not hardcoded); manual "add model" for anything listing omits
- [x] API keys AES-256-GCM encrypted (AAD = org + provider), shown as last 4 only; never sent in URLs
- [x] Test connection (lists models, marks status ok/error), default provider, enable/disable, default model per task (text / image / analysis)
- [x] Per-model pricing (Anthropic prefilled from published rates, editable) → cost estimates
- [x] Per-provider **monthly budget** and **requests-per-minute** caps enforced before each call; every call (incl. failures/refusals) recorded in usage

### AI tasks (suggestions only — never act on campaigns)
- [x] Prompt enhancement grounded in company profile + brand guidelines + disclaimers/compliance rules (`POST /api/ai/enhance-prompt`)
- [x] Ad copy variations (headline, primary text, description, Meta CTA enum, rationale) (`POST /api/ai/generate-text`)
- [x] Creative compliance analysis (text + optional image) → status, findings by area/severity, missing disclaimers, mandatory "advisory only" disclaimer (`POST /api/ai/analyze-creative`)
- [x] Provider routing: explicit choice → company's preferred provider → org default → first capable provider
- [x] Company access + `creatives.generate` enforced; prompts wrap company data/briefs in tags treated as data

### Background jobs
- [x] **Postgres-backed queue** (`FOR UPDATE SKIP LOCKED`), statuses pending/queued/processing/completed/failed/cancelled
- [x] Retries with exponential backoff for transient errors; no retry for validation/permission/refusal/config errors; stale-lock recovery
- [x] Cancel (queued), retry (failed/cancelled), idempotency keys, in-app notifications on completion/failure
- [x] Job owner's **current** access re-checked at execution (deactivated users' jobs fail)
- [x] Image generation job stores images in object storage; served through an access-checked route
- [x] Worker: `npm run worker` (production, multiple instances safe) or inline in the dev server (`AI_WORKER_MODE=inline`, default with PGlite) — verified starting in the dev server

### UI
- [x] AI Integrations: Providers (key, test, defaults, budget/rpm, monthly spend), Models & pricing, Playground (enhance / ad copy / compliance / image job), Jobs (auto-refresh, retry/cancel, thumbnails), Usage (month, by provider/model, estimated cost)
- [x] Dashboard integration health now reflects AI provider status (incl. "Untested") and queue health (stuck jobs)

### Testing
- [x] `tests/ai.test.ts` (16 tests) against fake Anthropic/OpenAI/Gemini endpoints recording every request — 80 tests total, all passing
- [x] Browser check (isolated DB): pages render, saving a provider works, inline worker starts. Found & fixed: provider card showed stale default models after save (would have wiped defaults on next save); dashboard showed untested keys as "Healthy".
- [ ] ⛔ **Live verification with real provider keys** (Anthropic / OpenAI / Gemini)

### Phase 3 limitations
- **No live provider calls yet.** Request shapes follow each provider's documented API and are verified against fakes only.
- **Video generation not built** (planned with the Creative Studio; adapters will run as jobs).
- **Gemini JSON** uses JSON mode + schema-in-prompt + server validation rather than native schema enforcement; malformed output returns a retryable error.
- **Cost estimates** depend on model prices entered in Models & pricing (only Anthropic prefilled); provider invoices are authoritative. Image prices must be entered manually.
- **Rate-limit counting** for AI uses the usage table (shared across instances); the generic API rate limiter is still per-instance memory.
- Images generated from the AI Integrations *Playground* stay in job output; Creative Studio images go to the Media Library.

## Phase 4 — AI Creative Studio & Media Library 🟡 (code complete & tested with mocked providers; no live generation yet)

### Data & storage
- [x] Migration `drizzle/0003_creative_studio.sql`: media_library, creative_requests, creative_request_companies, creative_variations, creative_versions, creative_assets, creative_prompts
- [x] **S3-compatible storage driver** (official AWS SDK; AWS S3 / R2 / MinIO / Supabase via endpoint + path-style; key prefix; optional SSE) — tested against an in-process S3-compatible server
- [x] Image processing with **sharp**: exact-size rendering (attention crop), logo overlay, upload re-encoding (metadata stripped)

### Creative Studio
- [x] Company selection grid (logo, website, brand completeness, Meta status, select all / filter)
- [x] One prompt → per-company adaptation using each company's profile, branding, contact details and disclaimers (one structured-output copy call per company)
- [x] Creative types: static, multiple static, carousel (2–10 cards), feed, story, ad copy only, headline only, redesign (image edit from library), variation of an existing creative. Video / short video / Reels shown **disabled** (no video adapter)
- [x] 13 styles + custom style; 5 size presets + custom sizes (multiple per request); 1–10 variations; quality; provider/model override; brand guidelines on/off; logo overlay; optional headline-in-image
- [x] Prompt enhancement with review before use; saved prompts (prompt management)
- [x] Pre-generation review: planned copy/image/compliance calls and image cost estimate; explicit Generate click; 200-image cap per request
- [x] Generation queue: per-company and per-creative statuses (pending/queued/processing/completed/failed/cancelled), auto-refresh, cancel, retry failed, single completion notification
- [x] Images generated once per aspect bucket and rendered to every requested size; saved to the company's Media Library and linked to the creative version
- [x] Creative detail: copy editor (new version), regenerate images, replace image from library, version history + restore, details/brand panel
- [x] Approved creative modified → new version + back to pending (approver notified)
- [x] Compliance: AI check (manual or automatic after generation) stored per version with advisory disclaimer; manual review with reviewer + note
- [x] Approval assignment: send one creative or a company's whole batch to an eligible approver; optional auto-assignment to the company's flagged approver (decisions themselves = Phase 5)

### Media Library
- [x] Grid with filters: company, image/video, AI/uploaded, creative status (approved / pending / rejected / draft / unused), tag, search; pagination
- [x] Upload (multi-file; PNG/JPEG/WebP ≤15 MB re-encoded, MP4/WebM ≤100 MB; SVG rejected), preview, download, rename/title/notes/tags, new versions, soft delete (blocked while used by a creative), "used by" links

### Testing
- [x] `tests/creatives.test.ts` (14 tests): bulk 2-company run (company-specific copy, exact output dimensions, media rows, usage + cost per image, one notification), validation & caps, carousel + copy-only, transient failure → exhausted → retry, cancel, redesign via image edits, tenant isolation (other company + other org), versions/approval reset/attach/delete-while-used, compliance AI + manual, approver eligibility + auto-submit, media sniffing/metadata stripping/versions/filters, imaging, S3 driver — **94 tests total, all passing**; `npm run build` passes
- [x] Browser check (isolated seeded DB, worker off so no provider is called): studio form → review dialog → queued request → cancel; seeded request grid with images; creative edit → v2; manual review; send for approval; media library filters, upload (API), detail dialog, delete; mobile 375 px. Found & fixed: horizontal overflow on phones (grid columns without `minmax(0,1fr)`).
- [ ] ⛔ **Live generation with real provider keys** (copy + images + edits)
- [ ] ⛔ **Live S3/R2 bucket** check (driver verified against a local S3-compatible fake only)

### Phase 4 limitations
- **No live provider runs yet.** Image request shapes (OpenAI `/images/generations` + `/images/edits`, Gemini image output) follow the docs and are tested against fakes only.
- **Video generation not built** — video types are visible but disabled.
- **Image sizes:** providers generate 1024², 1024×1536 or 1536×1024; exact ad sizes are produced by crop + resize (slight upscaling for 1080/1920 px; 9:16 crops ~16% of a 2:3 image).
- **Text in images** relies on the model when "Render headline inside the image" is on; default is text-free images with copy in Meta's fields.
- **A retried image step regenerates all of that creative's images** (partial results of a failed attempt are not kept).
- **Media served through the app** (no presigned URLs); videos have no range requests (seeking may not work for large files) and no duration/dimension probing.
- **Soft-deleted media is purged after `MEDIA_PURGE_DAYS`** (added post-roadmap); orphaned objects without a database row still aren't detected. Local files aren't migrated automatically when switching to S3.
- **Approver eligibility check** loads each org user's access profile (fine for tens–hundreds of users; optimise if orgs grow large).
- "Published" media filter arrives with Phase 6.

## Phase 5 — Approval workflow ✅ (email delivery untested against a real provider)

### Data
- [x] Migration `drizzle/0004_approval_workflow.sql`: approval_assignments, creative_approvals (append-only history), approval_comments (+ annotations, replies, resolve); creative approval columns (submitted/approved version, by, at); users.email_notifications

### Workflow (service: `src/server/modules/approvals/service.ts`)
- [x] Submit / resubmit to one or more eligible reviewers (message, due date); remove reviewer; bulk submit per company; auto-submit to the company's flagged approver after generation
- [x] Approve (`creatives.approve`), reject + request revision (`creatives.reject`, feedback required); decision must name the current version; concurrent decisions → 409
- [x] Approved version recorded and kept; any change to an approved creative → new version, back to pending, reviewers re-queued + notified
- [x] Revision requested → new version (edit, regenerated images, attached or uploaded replacement) → automatically pending, "revision uploaded" to reviewers
- [x] Upload replacement (reviewer or creator), fitted to the slot size, saved to the media library + new version
- [x] Comments with replies, resolve/reopen, author delete; rectangle annotations pinned to an image of a version
- [x] Append-only approval history + audit log entries for every step
- [x] Notifications: assigned, revision uploaded, re-approval needed, approved, rejected, revision requested, ready for publishing (users who can create campaigns), comments (in-app only)
- [x] **Optional email** channel: `EMAIL_DRIVER` none/log/smtp (nodemailer)/resend; queued as encrypted `email.send` jobs with retries, wiped after delivery; per-user opt-out; invitation emails

### UI
- [x] Creative Approval Center: "waiting for my review" + per-company dashboards (pending/approved/revision/rejected), tabs (My queue, Pending, Revisions requested, Approved, Rejected, Not submitted, History), company filter, search, pagination
- [x] Review page: preview per size/card, annotate by dragging, numbered markers linked to comments, version selector, side-by-side version compare with changed fields highlighted, full ad content + AI details + compliance, decision dialogs, reviewer list (assign/remove), upload replacement, history timeline
- [x] Notifications page email preference; invite dialog shows when an email was queued; dashboards show real "Pending approvals" and "Generated creatives"

### Testing
- [x] `tests/approvals.test.ts` (11 tests): eligibility, permissions, stale-version and double-decision 409s, notifications incl. ready-for-publishing, reject/resubmit, revision → auto-pending, re-approval after edit, replacement upload, unassign, comments/annotations/permissions, scope per company + dashboard counts, email encryption/opt-out/wipe/hidden jobs, invite email, no email when unconfigured — **105 tests total, all passing**; build passes; `npm audit --omit=dev` 0 vulnerabilities
- [x] Browser check (isolated seeded DB): approval center → review → annotate + comment → request revision → upload replacement (v2, auto-pending) → compare v1/v2 → approve → history tab, notification preference, dashboard metric, mobile 375 px
- [ ] ⛔ Real email delivery (SMTP / Resend) — verified with a test sender only

### Phase 5 limitations
- **Single decision per round:** any authorised reviewer's decision closes the round (no "all reviewers must approve" policy yet).
- **Due-date reminders/escalations** — added post-roadmap (worker reminders, overdue escalation, `approval.overdue` automation event).
- **Annotations are rectangles** on images (no freehand drawing, no annotations on video).
- **Email:** plain branded template, no digest/batching, no bounce handling; SPF/DKIM setup is on the sender's domain.
- **Self-approval is allowed** for users who hold both generate and approve permissions (recorded in history); a "no self-approval" org policy can be added if required.

## Phase 6 — Ad publishing from approved creatives 🟡 (code complete & tested against a mocked Graph API; not yet run against live Meta)

### Data
- [x] Migration `drizzle/0005_ad_publishing.sql`: ad_drafts (plan + progress + validation), tracking_parameters (UTM templates); ad_creatives.creative_version_no

### Workflow (`src/server/modules/publishing/service.ts`)
- [x] Approved-creative selection (current version must be the approved one); draft prefilled with approved copy, link, feed + 9:16 images, the company's ad account/Page/IG and default tracking template
- [x] Company → ad account → Page / Instagram → existing or new campaign (objective, Special Ad Categories, campaign or ad set budget) → existing or new ad set (budget, goal, countries, ages, placements) → ad content (copy, CTA, destination, tracking) → placement images
- [x] Validation with errors / warnings / info (approval still valid at pinned version, connection + account status, company consistency, budget rules + permission, Special Ad Category targeting, unsupported instant forms, URL/tracking checks, text length, images, compliance flags, duplicate ads)
- [x] Meta placement previews of the draft (`generatepreviews`: FB/IG feed, Stories, Reels, desktop) + local mock preview
- [x] Two-step publish: plan + one-time token bound to the exact draft content → create campaign/ad set (if new), upload images, creative (single image / placement-customised `asset_feed_spec` / carousel), ad — **all PAUSED**; Meta IDs stored; mirror rows linked to the creative version
- [x] Resume after partial failure without duplicates; Meta's user-facing error message saved on the draft
- [x] Post-publish: object statuses + **Activate…** per campaign / ad set / ad through the existing spend-confirmation flow (`campaigns.publish`)
- [x] Tracking templates (org or company, default per scope) with Meta dynamic parameters; "standard UTM" preset
- [x] Notifications to the draft and creative creators on publish; full audit trail
- [x] Media Library "Published to Meta" filter; published-ad counts on approved creatives; "Create Meta ad" on approved review pages; **Ad Publishing** nav item

### Testing
- [x] `tests/publishing.test.ts` (9 tests): approval gate + prefill, validation (missing campaign, budgets, copy diff, budget permission, foreign media), two-step publish with exact Meta payloads (PAUSED everywhere, asset_feed_spec rules, url_tags, Page identity), single-use token, token invalidated by edits, partial failure → resume without duplicate campaign/uploads, creative edited after approval blocks publish, existing campaign/ad set single-image path, Meta preview without creating ads, company scoping and permissions — **114 tests total, all passing**; build passes; `npm audit --omit=dev` 0 vulnerabilities
- [x] Browser check (isolated DB, fake Meta data): approved creative → Create ad → wizard prefilled → choose campaign/ad set → validate → standard UTM → publish confirmation (cancelled before any Meta call; fake token can't reach Meta), mobile 375 px. Found & fixed: validation results were lost because saving remounted the wizard; failure messages showed Meta's generic text instead of its user message.
- [ ] ⛔ **Live publish to a Meta sandbox/test ad account** (single image, placement-customised, carousel), live previews

### Phase 6 limitations
- **Not yet run against live Meta.** Payload shapes follow Meta's docs (incl. placement asset customization) and are verified against the fake only; expect small adjustments on the first live run.
- **Formats:** single image, placement-customised single image and carousel. **Video, instant-form lead ads, catalog/flexible/app ads aren't built** (no video creatives yet; instant forms need a lead-form builder).
- **Audience:** countries, ages, genders and placements in the wizard; detailed interest search, custom/lookalike audiences and city/radius targeting not yet.
- **Budgets:** daily budgets only in the wizard (lifetime budgets via Meta Ads Manager page); no scheduling of start/end in the wizard.
- **Publishing runs in the web request** (resumable). Very slow Meta responses could time out; retry resumes safely.
- **Duplicating an existing ad** remains available in Meta Ads Manager (Phase 2 duplicate action), not in the wizard.

## Phase 7 — Analytics & reporting 🟡 (code complete & tested with fake Meta/AI APIs; not yet run on live insights)

### Data
- [x] Migration `drizzle/0006_analytics.sql`: insight_breakdowns (campaign × platform × position, daily)
- [x] Sync extended: ad-level daily insights, placement breakdowns, engagement (post_engagement) and purchase conversion value (ROAS)
- [x] Scheduled background sync of stale ad accounts (`META_AUTO_SYNC_HOURS`, default 6; idempotent per interval; system job, audited)

### Reports (`src/server/modules/analytics/`)
- [x] Metrics: spend, impressions, reach*, frequency*, clicks, link clicks, CTR, CPC, CPM, leads, CPL, conversions, conversion rate, cost per conversion, ROAS, engagement, video views (* approximate)
- [x] Filters: company, ad account, campaign, ad set, ad, date range (presets or custom ≤ 400 days), objective, status, platform, placement
- [x] Overview with previous-period comparison and daily series; breakdowns by company / account / campaign / ad set / ad / creative / objective / platform / placement / day / week / month (weekly & monthly reports)
- [x] Creative analytics attribute Meta ads to app-made creatives (thumbnail, "app" badge) via the publishing link
- [x] Campaign / creative / company comparisons (sortable tables + compare chart for 2–6 rows)
- [x] Currency-safe everywhere (grouped by currency, mixed-currency notice)
- [x] CSV export (formula-safe) and server-rendered PDF report (summary + deltas, daily spend chart, company comparison, top campaigns, top creatives, weekly table, notes)
- [x] AI analytics assistant: scoped aggregated data → structured answer, highlights, typed recommendations, caveats; never changes anything; no AI call when there's no data
- [x] Spec endpoints `/api/analytics/company|campaign|creative|consolidated` + overview/breakdown/options/export/report/assistant; dashboards keep using the same mirror

### UI
- [x] Analytics & Reporting page: filter bar, data-freshness line, KPI grid with deltas, daily chart (metric/currency switch), breakdown tabs with sorting and comparison chart, CSV/PDF buttons, AI assistant panel with suggested questions

### Testing
- [x] `tests/analytics.test.ts` (11 tests): ad/placement sync + engagement/ROAS, scheduled sync (idempotent, worker, null-actor audit), totals/derived/previous period/series, breakdowns incl. placement/ad/time/filters, creative attribution, mixed currencies, analytics scope + forbidden, CSV formula safety + permission, PDF incl. non-Latin text, assistant scope (other company's data never in the prompt; no Meta writes), no-data path — **125 tests total, all passing**; build passes; `npm audit --omit=dev` 0 vulnerabilities
- [x] Browser check on seeded fake data: KPIs, daily chart, campaign/ad/creative/placement tabs, CSV + PDF downloads (PDF visually checked), mobile 375 px. Found & fixed: missing React keys in the breakdown table header.
- [ ] ⛔ Live insights from Meta (field names/attribution as returned by the real API); live assistant run with a real AI key

### Phase 7 limitations
- **Reach and frequency are approximate** (sums of daily reach; Meta's unique reach can't be re-aggregated across days/objects).
- **Date boundaries use UTC days**, while Meta reports in each ad account's time zone; the latest day can differ slightly and is still subject to Meta's attribution updates.
- **Sync window is the last 30 days** (manual sync can request up to 90); longer history needs repeated syncs over time (rows are kept).
- **Placement data is campaign-level** (can't combine placement with ad set/ad filters); demographic breakdowns (age/gender/region) aren't synced yet.
- **Ad-level insight paging is capped** (2,000 rows per sync) — very large accounts report `truncated` in the sync summary.
- **Automated/scheduled report emails** — delivered in Phase 8 (workflow D: scheduled PDF report + notification/email link).
- The assistant's answer quality depends on the configured model; it sees capped row counts (top 40 campaigns, 30 ads, 25 creatives).

## Phase 8 — Automation engine 🟡 (code complete & tested with fake Meta/AI APIs; not yet run against live Meta)

### Data
- [x] Migration `drizzle/0007_automation.sql`: automation_workflows, automation_runs, automation_recommendations

### Engine (`src/server/modules/automation/`)
- [x] Workflows with a trigger (event / schedule / manual), ordered actions and optional company scope; validated by a shared zod catalog (`src/lib/automation-catalog.ts`)
- [x] Events emitted from the app: creative request created, creative generated / submitted / approved / rejected / revision requested, ad published (emission never breaks the originating action)
- [x] Schedules: daily / weekly / monthly at a chosen hour (UTC); due workflows are picked up by the worker tick; `next_run_at` advanced atomically (no double runs)
- [x] Runs execute in the background job queue (`automation.run` system job) **as the workflow owner**, with the owner's permissions re-checked on every run (inactive owner or lost access → run fails, nothing executes)
- [x] Actions: notify (by permission / users / actor, optional email), submit for approval, create ad draft (never publishes), sync Meta, generate PDF report (+ optional AI summary), analyse performance → recommendations
- [x] Templates A–E from §16: A generated → submit for approval; B approved → ad draft + notify; C published → notify; D weekly sync + report + notify; E daily sync + analyse + notify
- [x] Run history with per-step status/messages, files (PDF artifacts) and linked recommendations
- [x] Recommendations inbox: rules (no-lead spend, high CPL vs per-currency average, max CPL, low CTR, scale candidates) + optional AI advisory suggestions; de-duplicated while open; expire after 7 days
- [x] **Spend safety:** recommendations are applied only by a person (pause directly; budget changes need a confirmation token). Optional auto-apply is limited to pauses and budget **decreases**, must be switched on by a user holding campaigns.edit + campaigns.publish + budgets.manage in the workflow's scope (explicit acknowledgement, audited), is capped at 10 changes per run, and is reset whenever the workflow's behaviour or owner changes. Budget increases are never automatic.
- [x] Report files are only linked/sent to users who can see the whole scope (analytics.view + data.export)

### UI
- [x] Automation page (workflows / runs / recommendations tabs, template cards), workflow editor (trigger, schedule, actions, scope), enable toggle, Run now, spend-change control with acknowledgement, run detail page (steps, files, recommendations), recommendations table with confirmation dialog

### Testing
- [x] `tests/automation.test.ts` (9 tests): validation & scoping, schedule computation, event flow B (draft + notification), disabled/other-company workflows don't run, inactive owner fails, workflow D (schedule, PDF, artifact permissions), workflow E (recommendations, no Meta writes), manual apply with confirmation + dismiss permissions, auto-apply guardrails + reset on edit — **134 tests total, all passing**; build passes; `npm audit --omit=dev` 0 vulnerabilities
- [x] Browser check on seeded fake data (worker on, Meta auto-sync off): template E run → recommendations → dismiss; template B event flow → ad draft + notification; runs tab; mobile 375 px. Found & fixed: company name missing on run-page recommendations.
- [ ] ⛔ Live run against Meta (sync, pause, budget decrease) and a real AI key for summaries

### Phase 8 limitations
- **Schedules are UTC only** (no per-workflow time zone yet).
- **AI suggestions are advisory only** — they never target an object and can't be auto-applied.
- **No webhooks, custom code, conditions/branches or delays** between actions; actions run sequentially and a failed step marks the run partial/failed.
- **Runs act as the owner** (the last person to save the workflow); if that person loses access the workflow fails until someone with access re-saves it.
- **Due-date reminders / escalations for approvals** — added after Phase 9 (see "Post-roadmap backlog"; `approval.overdue` event).

## Phase 9 — Security hardening & deployment 🟡 (code complete & tested locally; deployment artefacts not yet run — no Docker/Postgres/git on this machine)

Decisions taken with the user: RLS on **secrets tables only**, **Docker image** deployment, **Sentry-compatible optional** error reporting (ARCHITECTURE ADR-017).

### Security review
- [x] Independent read-only code review (authz, tenant isolation, spend safety, secrets, injection, XSS, uploads, sessions): no high-severity issues. All findings fixed + tested:
  - [x] Lists/exports/dashboard scoped by the permission behind them (campaigns.view / data.export / analytics.view / audit.view), not membership
  - [x] Client IP from the trusted proxy hop (`TRUSTED_PROXY_HOPS`); rate-limit store evicts LRU instead of clearing everything
  - [x] Company Meta ids (drive auto-linking) need org-wide `meta.connect`
  - [x] Open redirect via `/\host` closed (`safeNextPath`)
  - [x] Publish claim only publishes the confirmed content; draft edits refused while publishing
  - [x] Auto-applied budget "decreases" re-checked against the live Meta budget; no minimum floor that could raise spend
  - [x] Minor: no storage keys in company DTOs; AI job visibility + idempotency scoped to user/company; tracking-template company check; one-time links redacted from production email logs

### Account security
- [~] ~~TOTP two-step verification~~ — **removed Dec 2026** (owner request): login is password-only; MFA pages, API routes, enforcement and tests deleted; DB columns kept unused. Original: TOTP two-step verification (RFC 6238, replay-protected), QR enrolment, 10 recovery codes, enforcement for Super Admin/Admin in production (`MFA_ENFORCEMENT`), admin reset for lost devices, session states (`pending` / `enroll_required`) enforced centrally in API routes and pages
- [x] Password change (signs out other sessions), password reset by email (single-use 60-min link, no enumeration), signed-in sessions list + remote sign-out
- [x] UI: Account security page, sign-in code step, forced MFA setup page, forgot/reset password pages, member-page MFA status + reset

### Data protection
- [x] Migration `drizzle/0008_security_hardening.sql`: `secret_vault` with ENABLE + FORCE Row-Level Security (Meta tokens, AI keys, TOTP seeds moved there; old columns dropped), MFA/reset/rate-limit/heartbeat tables
- [x] Local PGlite runs as a non-superuser role, so dev and the full test suite run under RLS; `rlsStatus()` at startup + readiness probe flags superuser/BYPASSRLS roles
- [x] Encryption key rotation (`ENCRYPTION_KEY_PREVIOUS` fallback + `npm run secrets:rotate`, dry-run, idempotent; covers queued email payloads)

### Web & operations
- [x] Nonce-based CSP (no `'unsafe-inline'` scripts), strict fallback CSP for API/static responses
- [x] Shared rate limits in Postgres (`RATE_LIMIT_STORE`), MFA/reset endpoint limits
- [x] Error monitoring: scrubbed structured logs + optional Sentry envelopes; API 500s carry `X-Request-Id`/`requestId`; `onRequestError`; unexpected job failures; startup checks
- [x] `/api/health/ready` (database, RLS, worker heartbeat); worker heartbeat + housekeeping (expired sessions, reset tokens, rate-limit windows)
- [x] Dockerfile (web/worker/migrate, non-root), `docker-compose.yml` (Postgres + MinIO), `.github/workflows/ci.yml` (typecheck, tests, build, audit, Postgres migration as a non-superuser role, Docker build), `npm run smoke` post-deploy check
- [x] Docs: deployment runbook, backups & restore drill, key rotation, monitoring (SETUP §14–15), SECURITY, ADR-017, DATABASE_DESIGN, API spec

### Testing
- [x] `tests/hardening.test.ts` (21 tests) + automation live-budget test — **156 tests total, all passing** (whole suite now runs as a non-superuser DB role under RLS); typecheck clean; production build passes; `npm audit --omit=dev` 0 vulnerabilities
- [x] Fixed a date-dependent failure in the Phase 8 automation tests (fixed fake dates collided with "today − 2 days" on 2026-11-24)
- [x] Browser check on seeded fake data: smoke script 15/15 against the running app (nonce CSP, headers, readiness `database/rls/worker: ok`), MFA enrolment with an independently computed TOTP code, sign-out → password → code step (`next` preserved; app and API blocked until the code is entered), dashboard/analytics/creative studio/team load with no CSP violations, mobile 375 px without overflow. Found & fixed: "Off" badge shown during enrolment.
- [ ] ⛔ Docker build, compose stack and CI workflow not executed (no Docker/git here) — run in CI/staging first
- [ ] ⛔ Migrations + test suite against a real managed PostgreSQL, real S3 bucket, real SMTP/Resend, Sentry project

### Phase 9 limitations
- **RLS covers the secret vault only**; other tenant tables rely on the tested service layer (ADR-017 trade-off).
- **No Playwright E2E suite in CI** — end-to-end checks are scripted browser runs per phase plus the smoke script.
- **No performance/load testing** against production-sized data; indexes were reviewed per phase but not benchmarked.
- **Not built:** SSO (OIDC/SAML), passkeys/WebAuthn, breached-password checks, upload malware scanning, detection of orphaned storage objects (soft-deleted media purge was added afterwards), email bounce handling, DB-trigger enforcement of approval rules, KMS envelope encryption.
- **Last Super Administrator who loses both authenticator and recovery codes** needs an operator to clear MFA in the database (documented in SETUP troubleshooting).

## Branding — Koda Creative Studio by Bright Koda ✅

- [x] Default branding: app name **Koda Creative Studio**, company **Bright Koda**, footer "© <year> Bright Koda. Bright Koda is a brand of Swing Capital LLC.", Bright Koda logo (`public/brand/default-logo.jpg`)
- [x] Editable by the Super Administrator (permission `settings.manage`) in **Settings → Branding**: app name, company name, copyright text, logo upload (PNG/JPEG/WebP ≤ 2 MB, re-encoded to PNG ≤ 512 px, metadata stripped) and "use default logo"; changes audited; stored in `organizations.settings.branding` (no migration)
- [x] Applied to: sidebar logo + name + company name (replaces the organization name typed at setup; also on the invitation page, PDF report headers and the authenticator label), sign-in/setup/reset pages (logo, name, footer), browser tab title + icon, app footer on every page, emails (subject/body/button via an app-name placeholder), authenticator-app label, PDF reports (producer + copyright line), recovery-code file
- [x] Public `/api/branding/logo` serves the custom logo (sign-in page and browser icon need it before login); default served from `/brand/default-logo.jpg`; Dockerfile now ships `public/`
- [x] Tests: `tests/branding.test.ts` (4) — defaults, Super-Admin-only edits + validation + audit, logo re-encode/reject/restore and branded emails. Fixed during testing: a deadlock when an email was queued inside a transaction (branding lookup now reuses the transaction) and a lost placeholder in the invite email. **164 tests total, all passing**; build passes
- [x] Browser check (isolated seeded copy): sign-in page, sidebar, tab title, footer, Branding editor; changed the name → sidebar + tab updated → restored defaults; no console errors
- Note: the provided logo is 240 × 240 px; upload a larger square version (e.g. 512 × 512) in Settings → Branding for sharper display. The app's accent colour is unchanged (indigo).

## More AI providers: Leonardo.Ai ✅ · Midjourney ⛔ · invideo ⛔

Researched December 2026 against each vendor's own site/docs.
- [x] **Leonardo.Ai** (official REST API) added as an **image** provider: key stored encrypted in the RLS vault; Test connection via `GET /v2/models`; generation `POST /v2/generations` → poll `GET /v1/generations/{id}` (PENDING/COMPLETE/FAILED) → download from Leonardo's CDN only (https `*.leonardo.ai`, so a response can't make the server fetch other URLs); unsafe (NSFW-flagged) outputs dropped; clear errors for invalid key and missing API credits; documented image model slugs offered (Nano Banana 2, GPT Image 2, FLUX.2 Pro, Ideogram 3.0, Lucid Origin/Realism, Phoenix 1.0, Seedream 4.5, MAI Image 2.7, Recraft V4) and others can be added as models; sizes mapped to pairs Leonardo accepts (1024², 848×1264, 1264×848). Migration `drizzle/0011_email_change_leonardo.sql` (provider check constraint). Never used for copy/analysis.
- [ ] ⛔ **Midjourney**: no official public API (only an enterprise interest form). "Midjourney API" services automate consumer accounts against Midjourney's terms → not integrated; Leonardo provides comparable models officially.
- [ ] ⛔ **invideo**: no server-side API; it offers an MCP connector for personal AI assistants (user signs in with their invideo account). Workflow: create in invideo, upload finished videos to the Media Library.
- [x] AI Integrations page: Leonardo card (with "API credits are separate from the web plan" note) and a card explaining Midjourney/invideo
- [x] Tests: `tests/leonardo.test.ts` (3, fake Leonardo API) — **173 tests total, all passing**; build passes; browser-checked the AI Integrations page
- Limits: Leonardo bills in API credits, not USD, so the provider's monthly USD budget cap can't be enforced unless an image price is set per model (Models table); image editing/redesign of an existing creative still needs OpenAI or Gemini; not yet run against the real Leonardo API (needs your Leonardo API key).

## Account details: name & sign-in email ✅

- [x] **Account security → Profile & sign-in email** for every user (incl. the Super Administrator): edit display name; change sign-in email with the current password (+ authenticator code when two-step verification is on)
- [x] With email delivery configured: the change waits for a single-use 24-hour link sent to the **new** address (so a typo can't lock anyone out) and the **old** address is warned; pending change shown and cancellable. Without email delivery: applied immediately after re-authentication (UI warns to double-check)
- [x] Admins (`members.manage`) can correct a member's email on the member page — not their own (must use Account security), not someone with more permissions; the old address is notified; audited
- [x] Password change already existed (Account security → Password; Forgot password on the sign-in page)
- [x] Migration `drizzle/0011_email_change_leonardo.sql` (`email_change_tokens`); `/confirm-email` page (confirm needs a click, so email link scanners can't use up the link)
- [x] Fixed: email addresses pasted with surrounding spaces are now accepted
- [x] Tests: `tests/account-email.test.ts` (6) — **170 tests total, all passing**; build passes. Browser check (temporary copy): changed the Super Admin's email → old address rejected, new address signs in

## Post-roadmap backlog (local, no external accounts) 🟡 (code ✅ · tested; live email delivery of reminders not verified)

### Approval due dates
- [x] Migration `drizzle/0009_maintenance_and_performance.sql`: `approval_assignments.reminded_at / escalated_at`, index (status, due_at)
- [x] Worker sends a "due soon" reminder to each pending reviewer `APPROVAL_REMINDER_HOURS` (default 24) before the due date, once
- [x] When overdue: notice to the reviewer, escalation to whoever assigned it + users who can assign reviews in the company, audit entry, and a new automation event **"Approval is overdue"** (`approval.overdue`) usable as a workflow trigger (ad-draft action not allowed on it). Nothing is approved or reassigned automatically. Claimed with conditional updates (no duplicates across workers); re-assigning resets the flags
- [x] Approvals list and review page mark overdue reviews (computed on the server)

### Media retention
- [x] Worker permanently deletes media soft-deleted more than `MEDIA_PURGE_DAYS` (default 30; 0 = keep) — stored object first, then the row — only when nothing references it (creative versions, newer file versions, ad drafts, shared storage keys); audited per organization
- [ ] Orphaned objects with no database row (e.g. an upload interrupted between storage and DB write) aren't detected — needs a storage listing pass

### Performance
- [x] `npm run bench`: in-memory database with synthetic fake data (50 companies, 100 ad accounts, 1,000 campaigns, 10,000 ads, 390k daily snapshots, 120k placement rows, 100k audit rows), medians of the heaviest read paths
- [x] Found: ad-level date-range scans walked the unique index → added `reporting_snapshots (organization_id, level, day)` (14-day ad scan 361 → 74 ms)
- [x] Results on PGlite (single-threaded WASM, pessimistic vs. Postgres): dashboard 31 ms · audit log 18 ms · campaign list 97 ms · analytics overview 130 ms · campaign/company/placement breakdowns 95–155 ms · **ad / creative breakdowns 640–700 ms** (140k fact rows → 10k groups)
- [ ] Possible next step if ad-level reports feel slow on real data: aggregate facts per ad before the dimension joins (≈2× fewer joined rows); not done to avoid reworking the tested analytics query without real-world numbers

### Maintenance runner
- [x] Worker housekeeping every 10 min runs each task independently (sessions, reset links, rate-limit windows, approval deadlines, media purge); a failure is reported to monitoring and doesn't skip the rest
- [x] Tests: `tests/maintenance.test.ts` (4) — **160 tests total, all passing**; typecheck clean; build passes; `npm audit --omit=dev` 0
- [x] Browser check (seeded fake data, the e2e seed now includes an overdue review): approvals list shows "Overdue · was due …", review page marks the reviewer overdue, the worker's first pass delivered the in-app "Overdue review" notification; no console errors

---

## Known limitations & follow-ups (honest status)
- **Live verification outstanding:** Meta (Phases 2, 6, 7, 8), AI providers (3, 4, 7), S3, SMTP/Resend, Sentry and the Docker/CI pipeline have only been exercised against fakes/locally. Use a Meta sandbox ad account first.
- **Email delivery is optional and off by default** — configure `EMAIL_DRIVER` (SMTP or Resend) to email invites, approval notifications and password-reset links; otherwise invite links are shared manually and password resets need an admin.
- **Not yet run against a real managed PostgreSQL** — validated on PGlite (same SQL dialect, now including RLS under a non-superuser role); the CI workflow migrates a real Postgres 17 once the code is on GitHub.
- **Dev-only advisories:** `npm audit` reports 4 moderate issues in `drizzle-kit` dev tooling (not shipped; production dependencies: 0).
- **No git repository in this environment** — initialise git and push to GitHub so the CI workflow runs and changes are tracked.



## Self sign-up with admin approval (Dec 2026)
- [x] `/signup` page + `POST /api/auth/signup` (rate-limited, no account enumeration, password policy) — creates a `pending` user with no roles
- [x] Pending users can't sign in (clear "waiting for approval" message after a correct password)
- [x] Member managers notified (in-app + email when configured); Team list filter + banner; member page Approve (requires ≥1 role) / Reject
- [x] Migration `0010_self_signup` (adds `pending` to `users_status_chk`); `SELF_SIGNUP=approval|off`
- [x] Tests: `tests/signup.test.ts`

## Merge: email change + Leonardo.Ai + branding onto main (Dec 2026)
- [x] Brought the offline work (sign-in email change, Leonardo.Ai provider, editable branding) onto `main`, keeping self sign-up and the removal of two-step verification
- [x] Email change is password-only (no authenticator code); MFA UI/code from the offline copy not restored
- [x] Migrations renumbered: `0010_self_signup` unchanged; `email_change_tokens` table + Leonardo provider constraint combined into `0011_email_change_leonardo` (production needs `npm run db:migrate`)
- [x] Typecheck, 173 tests and production build pass

## Serverless job processing on Vercel (Dec 2026) ✅ (code ✅ · tested locally; live run on Vercel pending)
- [x] Root cause: on Vercel the mode resolved to `external`, but no `npm run worker` process exists there — creative requests stayed *Queued* forever (no worker heartbeat ever recorded)
- [x] New mode `AI_WORKER_MODE=serverless` (default when `VERCEL` is set); resolution centralised in `src/server/modules/ai/worker-mode.ts` (instrumentation, health, dashboard use it)
- [x] `kickServerlessWorker()` drains one job via `after()` after every successful API write and on `POST /api/ai/worker/kick` (sent by `AutoRefresh` while pages poll running work); concurrency cap `WORKER_SERVERLESS_CONCURRENCY` (default 2); SKIP LOCKED claims unchanged
- [x] `GET /api/cron/worker` (Bearer `CRON_SECRET`) for maintenance / scheduled syncs + automations; `vercel.json` daily cron (Hobby limit)
- [x] `/health/ready` no longer reports the worker as degraded in serverless mode
- [x] Tests: `tests/serverless-worker.test.ts` (mode resolution, one-job drain, concurrency cap, kick safety); typecheck, 178 tests and production build pass
- Limitation: jobs only advance while someone uses the app (requests/polls); a job cut off by the 300 s function limit returns to the queue after the 15-min stale-lock window. Exact-time scheduled automations need an always-on `npm run worker`.

## OpenAI Responses API for *-pro models (Dec 2026) ✅ (code ✅ · tested against the fake API; live run pending)
- [x] Live failure after the worker fix: `Copy generation failed: OpenAI error: This model is only supported in v1/responses` (copy model `gpt-5-pro`)
- [x] OpenAI adapter: models only served on the Responses API (`gpt-*-pro`, `o*-pro`, deep-research) use `POST /v1/responses` (strict `json_schema` via `text.format`, `store: false`); any other model that chat/completions rejects with that error falls back automatically
- [x] Tests: Responses routing + fallback (`tests/ai.test.ts`), fake API serves `/v1/responses`; typecheck and full suite pass
- Limitation: `gpt-5-pro` is slow and expensive for ad copy; a request over the 180 s provider timeout is retried with backoff. Prefer a faster default copy model in AI Integrations.


## Broken company logos on Vercel (Dec 2026) ✅ (storage on Supabase S3 · lost files need re-upload)
- [x] Root cause: `STORAGE_DRIVER=local` with `/tmp/uploads` on Vercel — uploaded files vanish between function instances, so `/api/companies/:id/logo` returns 404 while `logo_key` is still set
- [x] `LogoImage` client component: falls back to initials (or hides) when a logo fails to load; used by `Avatar`, Creative Studio company grid, request page and approvals
- [x] Supabase Storage prepared: private bucket `creativestudio-uploads`; `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` set on Vercel
- [x] `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` set, `STORAGE_DRIVER=s3`, redeployed; put/get/delete against the bucket verified from a Vercel sandbox
- [x] Fallback also covers images that fail before hydration (checked on mount)
- [ ] Re-upload the logos lost while on `/tmp` (and any other files uploaded before the switch)

## Image quality follows the request's Quality setting (Dec 2026) ✅ (tested against the fake API)
- [x] The Creative Studio "Quality" option only reached the copy model; images always used the provider default
- [x] `ImageRequest` / `ImageEditRequest` carry `quality`; OpenAI gpt-image generations and edits send `quality: low|medium|high` (not for dall-e); Gemini/Leonardo ignore it
- [x] Tests: `tests/creatives.test.ts` asserts the quality on generation and edit calls

## Greeting poster creatives (Dec 2026) ✅ (code ✅ · tested against the fake API; live run pending)
- [x] New `textInImage: "poster"` option ("Text in image" select in the Creative Studio): the image model designs a flyer-style greeting/announcement poster — headline + one supporting line (from the creative's description / primary text), optional short script greeting, theme artwork — on a light background
- [x] Logo composited top-center (larger) for posters; crop anchored to the top so the reserved logo band survives; ads keep the bottom-right logo
- [x] Tests: poster prompt contents, `posterSubline`, logo placement pixels (`tests/creatives.test.ts`)
- [x] Poster mode tells the copy model the description is printed on the image: one warm sentence (≤ 18 words) addressed to the audience, headline < 7 words (live posters had read like design descriptions)
- Limitation: on-image text is rendered by the image model — always proofread spelling before approval

## Info ad creatives (Dec 2026) ✅ (code ✅ · tested against the fake API; live run pending)
- [x] New `textInImage: "infoad"` ("Info ad" in the Text in image select): info-style lead ad matching the client's reference layout — large hook headline with a highlighted orange pill, photo, navy banner message with a yellow highlight, "Check Your Eligibility" CTA with phone, email and website from the company profile, optional `extraLine` (e.g. office numbers), bottom wave stripe
- [x] Copy model marks highlights with [ ] / { }; markers are stripped from the stored headline/description and carried at the end of the image prompt
- [x] Logo composited top-left (larger) for info ads
- [x] Live run: the image model sometimes drew a look-alike logo in the reserved corner → the real logo now sits on an opaque white rounded card covering that corner, and the prompt forbids drawing logos or the company name
- [x] Client feedback: no visible box behind the logo and the photo must be fully visible → card replaced by a soft white radial glow; prompt keeps the corner plain white and places the photo below it with faces uncropped
- [x] Tests: prompt contents incl. contact details and extra line, marker parsing, top-left logo pixels
- Note: questions about personal attributes (e.g. "Are you on Medicaid?") can be rejected by Meta ad review — the compliance check flags them

## Info ad layout variety (Dec 2026) ✅ (code ✅ · tested against the fake API; live run pending)
- [x] Client feedback: info ads always came out with the same design
- [x] Five distinct layouts (classic split, centered magazine, photo right, circle portrait, cut-out hero), each with its own typography and decoration; required texts (headline + pill, banner + highlight, CTA phone, email, website) are in every layout
- [x] `pickInfoLayout`: each variation of a request gets a different layout, every regeneration moves to the next one, and each request starts at its own offset; the logo position follows the layout (top-left or top-center)
- [x] Tests: rotation, all layouts carry every required text, no empty bullet lines

## SMTP settings in the app + Vercel environment fallback (Dec 2026) ✅ (code ✅ · tested with a captured transport and a real failing SMTP lookup; not yet sent through a real mailbox)
- [x] Settings → Email delivery (`settings.manage`): host, port, STARTTLS/SSL, username, password, from email/name, reply-to, on/off; quick setup for Gmail, Microsoft 365, Zoho, Postmark (`smtp.postmarkapp.com:587`, Server API Token as username + password), Resend, SendGrid, Amazon SES; "Send test email" with readable errors; Remove
- [x] Password encrypted in `secret_vault` (`email_smtp`, migration `0012_smtp_settings`), never returned; other fields in `organizations.settings.email`; audited
- [x] Delivery order: saved SMTP (when on) → environment variables (`EMAIL_DRIVER` smtp/resend/log, e.g. on Vercel) → none; every "is email available" check (invites, password reset, email change, notifications, Team banner) uses the same rule
- [x] Security: public-host check in production (SSRF), TLS required, header-injection-safe sender fields, credential-free error messages, test sends rate-limited
- [x] Tests: `tests/email-settings.test.ts` (7); typecheck, 198 tests and production build pass; browser check on a seeded instance (save, status badge, saved-password placeholder, test send to a non-existent host shows "SMTP server not found")
- [ ] Send a real test email with your provider's SMTP credentials (Settings → Email delivery → Send test email)

## Invitation emails for new members (Dec 2026) ✅ (code ✅ · tested with captured emails + local log driver; live delivery depends on the server's email provider)
- [x] Root cause of "users don't get an invitation email": invitations and the email were already built, but with no `EMAIL_DRIVER` the email is silently skipped — and the dialog always said "email delivery is not configured", even when it was
- [x] Richer invitation email: who invited them, roles, companies, sign-in email, expiry date, Accept button + plain backup link; branded app name
- [x] Invite dialog and Resend invitation show the truth: "Invitation email sent to …" or "No email was sent — share this link"; API returns `emailEnabled`, `emailTo`
- [x] Team page warns admins when email delivery is off
- [x] Existing members added to a company also get an email (respects their notification setting)
- [x] Tests: `tests/invitations.test.ts` (content, working link, resend invalidates old link, no-email fallback, company assignment email); typecheck and 191 tests pass; browser check on a seeded test instance (dialog + logged email)
- [ ] Production: set `EMAIL_DRIVER=resend` + `RESEND_API_KEY` + `EMAIL_FROM` (or `smtp` + `SMTP_URL`) on the server, with SPF/DKIM for the sending domain — until then no email leaves the app

## Migration history bridge for databases from the earlier offline build (Dec 2026) ✅
- [x] Problem: a database migrated by the earlier deploy zip recorded `0010_email_change` / `0011_leonardo_provider`; drizzle would skip the newer-numbered but older-dated `0010_self_signup` and `0011_email_change_leonardo` would fail (`email_change_tokens` already exists)
- [x] `src/server/db/reconcile.ts` runs before migrations (PGlite and Postgres): only when the old entries exist and the new ones don't, it applies the combined effect idempotently (table, indexes, `pending` status, Leonardo constraint) and records both migrations exactly as drizzle would. Fresh and already-current databases are untouched; migration files unchanged
- [x] Tests: `tests/migration-reconcile.test.ts`; typecheck, 187 tests and production build pass

## SMTP password reuse guard (Dec 2026) ✅
- [x] Review of the email-delivery update: a blank password reused the saved SMTP password even after the host, port or username changed, which could send the stored secret to another server
- [x] Saving or test-sending with a changed host/port/username now requires the password again (`assertPasswordReuseAllowed`); test in `tests/email-settings.test.ts`
- [x] Production database: migration `0012_smtp_settings` applied and recorded in `drizzle.__drizzle_migrations`

