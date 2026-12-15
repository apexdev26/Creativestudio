# API Specification (REST, v1 — Phases 1–9)

Base URL: `{APP_URL}/api` · JSON over HTTPS · Status: ✅ implemented & tested · ⏳ planned (phase).

## Conventions

**Authentication** — session cookie (`apex_session`, `__Host-apex_session` in production), `HttpOnly`, `SameSite=Lax`. Obtained from `/auth/login`, `/auth/setup` or `/auth/accept-invite`.

**CSRF** — every `POST/PUT/PATCH/DELETE` must carry an `Origin` header equal to `APP_URL` (browsers do this automatically for same-origin `fetch`). Otherwise `403 csrf_failed`.

**Errors** — uniform envelope:
```json
{ "error": { "code": "validation_failed", "message": "Validation failed", "details": { "fieldErrors": { "name": ["Name is required"] } } } }
```
| HTTP | code | meaning |
|---|---|---|
| 400 | `bad_request` | malformed JSON / invalid upload |
| 401 | `unauthenticated` | missing/expired session or bad credentials |
| 403 | `forbidden` / `csrf_failed` | lacks permission / cross-site request |
| 404 | `not_found` | doesn't exist **or is outside your tenant/company scope** (ids aren't probeable) |
| 409 | `conflict` | duplicate, last-super-admin rule, role in use, confirmation mismatch |
| 422 | `validation_failed` | zod field errors in `details.fieldErrors` |
| 429 | `rate_limited` | `Retry-After` header set |
| 500 | `internal_error` | generic; details only in server logs |

**Rate limits** (per instance, Redis-backed in P3): login 10/15 min/IP · setup 5/15 min/IP · invite-accept 10/15 min/IP · authenticated reads 600/min/user · writes 120/min/user. Accounts lock for 15 min after 10 failed logins.

**Permissions** — listed per endpoint. "in company" = org-wide grant or a role scoped to that company, *and* the user can access the company.

---

## Auth
| Method | Path | Auth | Body | Response | |
|---|---|---|---|---|---|
| POST | `/auth/setup` | public (first run only) | `{organizationName, name, email, password}` | `201 {user}` + cookie; `409` once setup done | ✅ |
| POST | `/auth/password-reset/request` | public | `{email}` | always `202 {ok, emailEnabled}` (no enumeration); emails a single-use 60-min link to active accounts when an email driver is configured | ✅ P9 |
| POST | `/auth/password-reset/confirm` | public | `{token, password}` | `200`; signs out every session; 400 invalid/used/expired link | ✅ P9 |
| POST | `/auth/logout` | session | — | `200 {ok}`; cookie cleared, session deleted | ✅ |
| POST | `/auth/accept-invite` | public | `{token, name, password}` | `200 {user}` + cookie; single-use token | ✅ |
| POST | `/auth/signup` | public | `{name, email, password}` | `202 {ok}` — creates a **pending** account (no roles, can't sign in) and notifies member managers; same response for existing emails; 5 / hour per IP; `403` when `SELF_SIGNUP=off` | ✅ |
| GET | `/auth/me` | session | — | `{id,name,email,organizationId,roles[],permissions[],companyPermissions{},accessAll}` | ✅ |

### Branding ✅
| Method | Path | Access | Body / response |
|---|---|---|---|
| GET | `/settings/branding` | signed in | `{appName, companyName, copyrightText, logoUrl, hasCustomLogo}` |
| PUT | `/settings/branding` | `settings.manage` | `{appName 2–60, companyName 2–80, copyrightText 0–200}` (plain text, no `<` `>`); audited |
| GET | `/settings/email` | `settings.manage` | `{settings: {enabled, host, port, security, username, fromEmail, fromName, replyTo, updatedAt, lastTest} \| null, hasPassword, active, environment}` — the password is never returned; `active.source` = `settings` \| `environment` \| `none` |
| PUT | `/settings/email` | `settings.manage` | `{enabled, host, port 1–65535, security: starttls\|ssl, username, password? (blank keeps saved), fromEmail, fromName, replyTo?}`; password stored in `secret_vault` (`email_smtp`); in production the host must resolve to a public address; audited |
| DELETE | `/settings/email` | `settings.manage` | Removes saved SMTP settings and password (falls back to environment variables) |
| POST | `/settings/email/test` | `settings.manage` | Same body as PUT; sends a test email to the caller synchronously; 400 with a readable reason on failure (never includes credentials); rate-limited 10 / 15 min |
| POST / DELETE | `/settings/branding/logo` | `settings.manage` | multipart `file` (PNG/JPEG/WebP ≤ 2 MB → re-encoded PNG ≤ 512 px) / back to default logo |
| GET | `/branding/logo` | **public** | custom logo PNG (`nosniff`, sandbox CSP) or 302 to the default `/brand/default-logo.jpg` |

### Account security (Phase 9) ✅

| Method | Path | Session | Body | Response |
|---|---|---|---|---|
| POST | `/me/password` | full | `{currentPassword, newPassword}` | signs out other sessions |
| GET / PATCH | `/me/profile` | full | — / `{name}` | `{name, email, mfaEnabled, pendingEmail, pendingExpiresAt, emailDelivery}` |
| POST | `/me/email` | full | `{newEmail, currentPassword, code?}` (code required when MFA is on) | `{status:"verification_sent", pendingEmail}` (email delivery on) or `{status:"changed", email}`; 409 if the address is taken |
| DELETE | `/me/email` | full | — | cancels a pending change |
| POST | `/auth/confirm-email` | public | `{token}` | `{email}`; single-use, 24 h; 409 if the address was taken meanwhile |
| PATCH | `/members/:id` (+ `email`) | `members.manage` | `{email}` | admin correction; not for yourself or members with more permissions; old address notified |
| GET | `/me/sessions` | full | — | `{sessions:[{id, createdAt, lastSeenAt, ipAddress, userAgent, current}]}` |
| DELETE | `/me/sessions/:id` | full | — | own sessions only (404 otherwise) |
| POST | `/me/sessions/revoke-others` | full | — | `{revoked}` |

Password, session and reset endpoints are rate-limited (5 / 15 min per IP for resets).

Password policy: ≥12 chars, letters + numbers.

## Health
| GET | `/health` | public | — | `{status:"ok",database:"ok"}` or `503` (liveness) | ✅ |
| GET | `/health/ready` | public | — | `{status: ok|degraded, checks:{database, rls, worker}}`; `503` only when the database is unreachable. `rls` = RLS actually enforced for the DB role; `worker` = heartbeat < 2 min (inline/external modes only; not checked in serverless mode) | ✅ P9 |
| GET | `/cron/worker` | `Authorization: Bearer $CRON_SECRET` | — | Housekeeping for serverless hosts (maintenance, scheduled Meta syncs/automations, drains up to 3 jobs) → `{ok, metaSyncs, automations, processed}`; `401` bad secret; `404` when `CRON_SECRET` is unset/short | ✅ |

**Every API response** carries `X-Request-Id` (echoes a valid incoming `X-Request-Id`, else a new UUID); unexpected 500s include `error.requestId` for support and are reported (scrubbed) to the error monitor.

## Companies
| Method | Path | Permission | Notes | |
|---|---|---|---|---|
| GET | `/companies?q=&status=active\|inactive\|all&page=&pageSize=` | `companies.view` (anywhere) | Only companies visible to caller. `{items[],total,page,pageSize}`; each item includes `logoUrl`, `brandColor`, `memberCount` | ✅ |
| POST | `/companies` | `companies.manage` (org) | Body = company fields (below). `201` | ✅ |
| GET | `/companies/:id` | `companies.view` in company | includes `brand` | ✅ |
| PATCH | `/companies/:id` | `companies.manage` in company | Partial update — **only sent keys change**. Also accepts `{status:"active"\|"inactive"}` | ✅ |
| DELETE | `/companies/:id` | `companies.manage` in company | Body `{confirmName}` must equal company name. Soft delete. `204` | ✅ |
| GET/PUT | `/companies/:id/brand` | view / `companies.manage` | Brand guidelines (colors `#RRGGBB`) | ✅ |
| GET | `/companies/:id/logo` | `companies.view` in company | Streams image, `Cache-Control: private` | ✅ |
| POST | `/companies/:id/logo` | `companies.manage` | `multipart/form-data` `file`; PNG/JPEG/WebP by magic bytes; ≤2 MB | ✅ |
| DELETE | `/companies/:id/logo` | `companies.manage` | | ✅ |
| GET | `/companies/:id/members` | `companies.view` in company | | ✅ |
| GET | `/companies/:id/dashboard` | `companies.view` in company | KPI metrics; unavailable metrics are `{value:null,available:false,reason}` | ✅ |

**Company fields**: `name*` (2–160), `dbaName`, `website` (http/https), `industry`, `description`, `targetAudience`, `serviceArea`, `primaryContactName`, `primaryContactEmail`, `primaryContactPhone`, `facebookPageId`, `instagramAccountId`, `metaBusinessId` (numeric), `metaAdAccountId` (`act_`+digits or digits), `advertisingObjectives[]` (`OUTCOME_AWARENESS|TRAFFIC|ENGAGEMENT|LEADS|APP_PROMOTION|SALES`), `preferredAiProvider` (`openai|anthropic|gemini|null`).

## Members
| Method | Path | Permission | Notes | |
|---|---|---|---|---|
| GET | `/members?q=&status=&companyId=` | `members.view` | Each: `roles[]` (org-wide), `companies[]` (filtered to caller's visible companies, with `isApprover`, company `roles[]`). Never includes password data | ✅ |
| POST | `/members` | `members.manage` | `{email,name,roleIds[≥1],companies?:[{companyId,isApprover}]}` → `201 {member, inviteUrl, expiresAt}`. Invite link is one-time, 7-day expiry; only its hash is stored | ✅ |
| GET | `/members/:id` | `members.view` | | ✅ |
| PATCH | `/members/:id` | `members.manage` | `{name?, roleIds?, status?: "active"\|"deactivated"}`. Deactivation revokes sessions. **Approving a sign-up:** `status: "active"` on a `pending` member (needs ≥1 role, e.g. in the same request); `status: "deactivated"` rejects it. Can't deactivate self; must keep ≥1 active Super Admin; can't grant/modify roles beyond own permissions | ✅ |
| POST | `/members/:id/resend-invite` | `members.manage` | New link; previous pending links invalidated | ✅ |
| POST | `/members/assign-company` | `members.manage` | `{userId, companyId, isApprover?, roleIds?[]}` (company-scoped roles). Upsert. Notifies assignee | ✅ |
| POST | `/members/unassign-company` | `members.manage` | `{userId, companyId}` — also removes company-scoped roles | ✅ |

## Roles & permissions
| GET | `/roles` | `members.view` | roles with `permissions[]`, `memberCount`, `isSystem` | ✅ |
| POST | `/roles` | `roles.manage` | `{name, description?, permissions[]}` — custom role; only permissions the caller holds | ✅ |
| PATCH | `/roles/:id` | `roles.manage` | custom roles only (system roles → 403) | ✅ |
| DELETE | `/roles/:id` | `roles.manage` | `409` if assigned | ✅ |
| GET | `/permissions` | session | catalogue `{key,category,description,orgLevelOnly}` | ✅ |

## Audit, notifications, dashboard, search, preferences
| GET | `/audit-logs?companyId=(uuid\|none)&userId=&entityType=&action=&status=&from=&to=&q=&page=&pageSize=` | `audit.view` | org-scoped, newest first | ✅ |
| GET | `/notifications?unread=true&limit=` | session | `{items[], unread}` — own only | ✅ |
| POST | `/notifications/read` | session | `{ids?: uuid[]}` (omit = all) | ✅ |
| GET | `/dashboard/overview?companyId=` | session | consolidated metrics in caller's scope | ✅ |
| GET | `/search?q=` | session | `{companies[], members[]}` within caller's scope | ✅ |
| POST | `/preferences/company` | session | `{companyId: uuid\|null}` — sets top-bar company context cookie (validated) | ✅ |

---

## Meta integration (Phase 2) ✅ (tested against a mocked Graph API)

Meta-specific error codes: `reauthorization_required` (409, connection expired/revoked → reauthorize), `upstream_error` (502, Meta rejected the call; `details` has `metaCode`, `metaSubcode`, `userTitle`, `userMessage`, `fbtraceId`), `integration_not_configured` (503, `META_APP_ID/SECRET` missing), `rate_limited` (Meta throttling).

Money: budgets are integers in the ad account's **minor units** (Meta convention; e.g. 5000 = $50.00, zero-decimal currencies use offset 1). Insight spend values are in major units.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/meta/config` | `meta.view` | `{oauthConfigured, missing[], apiVersion, redirectUri, scopes[], loginConfigId}` — no secrets |
| GET | `/meta/oauth/start` | `meta.connect` | 302 to Facebook Login with single-use state |
| GET | `/meta/oauth/callback?code&state` | `meta.connect` (same user) | Exchanges for a long-lived token, discovers assets, 302 to `/meta-integrations?connected=1` or `?error=` |
| GET | `/meta/connections` | `meta.view` | Connection DTOs (token hint, expiry, scopes, missingScopes, status, lastError) |
| POST | `/meta/connections` | `meta.connect` | `{accessToken}` System User token → `201 {connection, discovered}` |
| DELETE | `/meta/connections/:id` | `meta.connect` | Revoke + destroy token; history kept |
| POST | `/meta/connections/:id/sync` | `meta.connect` | Re-discover assets → `{adAccounts, pages, instagramAccounts, businesses, autoLinked, warnings}` |
| GET | `/meta/accounts?companyId=` | `meta.view` | Ad accounts visible to the caller |
| POST | `/meta/accounts/:id/sync` | `campaigns.view` on account | `{days?}` → `{campaigns, adSets, ads, insightRows, truncated}` |
| GET | `/meta/pages?companyId=` | `meta.view` | `{pages[], instagramAccounts[]}` |
| POST | `/meta/assets/link` | `meta.connect` | `{assetType: ad_account\|page\|instagram, assetId, companyId\|null}` |
| GET | `/meta/campaigns?q&companyId&adAccountId&status&objective&days` | `campaigns.view` | Campaigns + aggregated perf + ctr/cpc/cpm/cpl/frequency |
| POST | `/meta/campaigns` | `campaigns.create` (+`budgets.manage` if budget) | `{adAccountId, name, objective, specialAdCategories[], budgetMode: adset\|campaign, dailyBudget?, lifetimeBudget?, stopTime?, bidStrategy?, adsetBudgetSharing?}` → created **PAUSED** |
| GET | `/meta/campaigns/export` | `data.export` | CSV (same filters) |
| GET | `/meta/adsets?adAccountId&campaignId` | `campaigns.view` | |
| POST | `/meta/adsets` | `campaigns.create` (+`budgets.manage`) | `{campaignId, name, dailyBudget?, lifetimeBudget?, optimizationGoal, billingEvent?, bidStrategy?, bidAmount?, startTime?, endTime?, pageId?, pixelId?, customEventType?, destinationType?, targeting:{countries[], ageMin, ageMax, genders[], interestIds[], placements: "automatic"\|{publisherPlatforms[], facebookPositions[], instagramPositions[]}, advantageAudience}}` → **PAUSED** |
| GET | `/meta/ads?adAccountId&adSetId` | `campaigns.view` | |
| POST | `/meta/ads` | `campaigns.create` | JSON or multipart (`data` JSON + `image` file). `{adSetId, name, pageId, instagramAccountId?, primaryText, headline, description?, link, cta, urlTags?, imageUrl?}` → creative + ad **PAUSED** |
| GET | `/meta/ads/:id/preview?format=` | `campaigns.view` | `{format, src}` — https facebook.com iframe URL. Formats: `DESKTOP_FEED_STANDARD, MOBILE_FEED_STANDARD, INSTAGRAM_STANDARD, INSTAGRAM_STORY, INSTAGRAM_REELS, FACEBOOK_STORY_MOBILE, FACEBOOK_REELS_MOBILE` |
| POST | `/meta/actions` | see below | Edits existing objects |

`POST /meta/actions` bodies:
- `{action:"set_status", level:"campaign"|"adset"|"ad", id, status:"PAUSED"|"ARCHIVED"}` — `campaigns.edit`, executes immediately.
- `{action:"set_status", …, status:"ACTIVE"}` — `campaigns.publish`, **two-step**.
- `{action:"update_budget", level:"campaign"|"adset", id, dailyBudget?|lifetimeBudget?}` — `budgets.manage`, **two-step**.
- `{action:"rename", level, id, name}` — `campaigns.edit`.
- `{action:"duplicate", level, id}` — `campaigns.create`; Meta `/copies` with `status_option=PAUSED` (deep copy for campaigns/ad sets), then re-sync.

Two-step flow: the first call returns `{status:"confirmation_required", confirmationToken, expiresAt, summary:{change, adAccount, currency, warning}}` and sends nothing to Meta. Resend the **identical** body plus `confirmationToken` → `{status:"done"}`. Tokens are single-use, expire in 10 minutes, and are bound to the user, action and exact payload; any mismatch → `409 conflict`.

---

## AI integrations (Phase 3) ✅ (tested against mocked providers)

Providers (`providerKey`): `openai` (text, image, analysis; text/JSON via chat/completions, or the Responses API for models only served there such as `gpt-5-pro`), `anthropic` (text, analysis), `gemini` (text, image, analysis), `leonardo` (image only — Leonardo.Ai REST API v2 create + v1 poll). Midjourney and invideo have no official server-side API and are not providers.

`POST /ai/worker/kick` (any signed-in user) → `{mode}`: sent by pages that poll running work; in serverless mode it drains one queued job in the background of the request (no job data is returned). In every mode, any successful state-changing API call also triggers a serverless drain.

Errors: `integration_not_configured` (no provider/model set up), `rate_limited` (provider throttling, or the org's monthly budget / requests-per-minute cap — message says which), `upstream_error` (provider failure; `details.kind = "refusal"` when the model declined), `bad_request` (unsupported task/model). Keys are never returned; providers return `keyHint` (`••••last4`).

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/ai/providers` | `creatives.generate` or `integrations.manage` | All 3 providers with `configured, keyHint, isEnabled, isDefault, defaultModels, limits, status, lastError` |
| POST | `/ai/providers` | `integrations.manage` | `{providerKey, apiKey?, isEnabled?, isDefault?, defaultModels?: {text?, image?, analysis?}, limits?: {monthlyBudgetUsd, requestsPerMinute}}` (omit `apiKey` to keep) |
| DELETE | `/ai/providers/:key` | `integrations.manage` | Deletes the stored key |
| POST | `/ai/providers/:key/test` | `integrations.manage` | Lists models with the key → `{ok, models}` or `{ok:false, error}`; stores discovered models |
| GET | `/ai/models?provider=` | as GET providers | Discovered/added models with prices |
| POST | `/ai/models` | `integrations.manage` | `{providerKey, modelId, capabilities[]}` manual add |
| PATCH | `/ai/models/:id` | `integrations.manage` | `{inputPricePerM?, outputPricePerM?, imagePrice?, isEnabled?}` |
| POST | `/ai/enhance-prompt` | `creatives.generate` in company | `{companyId, prompt, objective?, platform?, format?, dimensions?, providerKey?, model?, quality?: low\|medium\|high}` → `{enhancedPrompt, notes[], provider, model, costUsd}` |
| POST | `/ai/generate-text` | `creatives.generate` in company | Ad copy: `{companyId, brief, objective?, variations 1-10, destinationUrl?, …}` → `{variations:[{headline, primaryText, description, cta, rationale}], …}` |
| POST | `/ai/analyze-creative` | `creatives.generate` in company | JSON or multipart (`data` + `image` ≤5 MB): `{companyId, headline, primaryText, description, cta, destinationUrl}` → `{status: pass\|needs_review\|high_risk, summary, findings[{area, severity, issue, suggestion}], missingDisclaimers[], disclaimer}` |
| POST | `/ai/generate-image` | `creatives.generate` in company | Enqueues `ai.image` job: `{companyId, prompt, size: 1024x1024\|1024x1536\|1536x1024, count 1-4, providerKey?, model?}` → `202 job`; optional `Idempotency-Key` header |
| GET | `/ai/jobs?status=&companyId=&limit=` | `creatives.generate` | Jobs in visible companies |
| POST | `/ai/jobs` | `creatives.generate` in company | `{jobType: ai.ad_copy\|ai.image, input, idempotencyKey?}` → 202 |
| GET | `/ai/jobs/:id` | visible company | |
| POST | `/ai/jobs/:id/cancel` | `creatives.generate` | Queued/pending only (409 otherwise) |
| POST | `/ai/jobs/:id/retry` | `creatives.generate` | Failed/cancelled only |
| GET | `/ai/jobs/:id/images/:n` | visible company | Generated image bytes (`Cache-Control: private`) |
| GET | `/ai/usage` | `integrations.manage` | Current month by provider/model + `totalCostUsd` |

`POST /api/ai/generate-video` (requirements §19) is **not implemented** — no video provider adapter yet (video creative types are listed but disabled in the Creative Studio).

## Creative Studio & media library (Phase 4) ✅ (tested against mocked providers)

"Visible" = the caller can access the company and holds `creatives.view` there. Out-of-scope ids → 404.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/creative-studio/companies` | `creatives.generate` | Company grid: logo flag, website, `brandStatus` (`complete`/`partial`/`missing` + `brandMissing[]`), brand fields, Meta status (`connected`/`attention`/`none`, ad-account count) |
| POST | `/creative-requests/estimate` | `creatives.generate` in every company | Same body as create. Validates everything, calls no provider → `{plan:{companies, variations, textCalls, imageCalls, files, complianceCalls}, providers:{text, image, analysis}, estimate:{imageCostUsd|null, note}}` |
| POST | `/creative-requests` | `creatives.generate` in every company (+ `creatives.assign` when `submitForApproval`) | Body: `{title?, prompt 10–4000, companyIds[1–50], creativeType, styles[≤5], customStyle?, sizes[] (preset keys "1080x1080","1080x1350","1080x1920","1200x628","1080x566" or {width,height} 200–4096, ratio 1:3–3:1, ≤6), variations 1–10, cards 2–10 (carousel), objective?, destinationUrl?, quality, useBrandGuidelines, overlayLogo, textInImage: none|headline|poster|infoad (poster = designed greeting/announcement layout: headline + one supporting line, logo top-center; infoad = info-style lead ad: hook headline with highlighted pill, banner message, "Check Your Eligibility" CTA with the company profile phone, email and website, logo top-left), extraLine? (infoad only, ≤ 200 chars, printed exactly), autoCompliance, submitForApproval, sourceMediaId? (redesign), sourceVariationId? (existing_variation), textProviderKey?, textModel?, imageProviderKey?, imageModel?}` → **202** `{id, plan}`. 400 if > 200 image generations, inactive company, or redesign with a provider that can't edit images; 422 for video types; 503 when no provider is configured |
| GET | `/creative-requests?limit=` | `creatives.view` anywhere | Requests touching visible companies; `status` (`queued`/`processing`/`completed`/`partial`/`failed`/`cancelled`) and counts computed over visible companies only |
| GET | `/creative-requests/:id` | visible | Request + per-company `{status, error, adaptedPrompt, variations[] with current assets}` (only visible companies) |
| POST | `/creative-requests/:id/cancel` | `creatives.generate` in all its companies | Cancels queued steps (running steps finish). 409 when already finished |
| POST | `/creative-requests/:id/retry` | same | Re-queues failed/cancelled company and image steps → `{requeued}`; 409 if none |
| GET / POST | `/creative-prompts` | `creatives.generate` | Saved prompts `{title, prompt}` |
| DELETE | `/creative-prompts/:id` | author or org-wide `creatives.generate` | |
| GET | `/creatives?companyId=&approvalStatus=&q=&limit=` | visible | Completed creatives (picker / later approvals) with `thumbnailMediaId` |
| GET | `/creatives/:id` | visible | Creative + current assets, versions (with assets), compliance, approver, brand, request, `permissions{edit, assign, review, media}` |
| PATCH | `/creatives/:id` | `creatives.generate` | `{title?, headline?, primaryText?, description?, cta?, destinationUrl?, notes?, imagePrompt?, cards? (carousel, same count), changeNote?}` → new version; approved → pending (approver notified). 409 while generating |
| DELETE | `/creatives/:id` | `creatives.generate` | Soft delete (media stay in the library) |
| POST | `/creatives/:id/regenerate` | `creatives.generate` | `{imagePrompt?}` → queues new images (202); result is a new version |
| POST / DELETE | `/creatives/:id/assets` | `creatives.generate` | Attach a same-company library image `{mediaId, role?, sizeKey?}` / remove `{role, sizeKey}` → new version |
| POST | `/creatives/:id/restore` | `creatives.generate` | `{versionNo}` → copies that version's content + images into a new version |
| POST | `/creatives/:id/compliance` | `creatives.generate` | Runs the advisory AI check on the current version (calls the analysis provider) → `{compliance, disclaimer}` |
| PUT | `/creatives/:id/compliance` | `creatives.approve` or `creatives.generate` | Manual review `{status: pass|needs_review|high_risk, note}` |
| POST | `/creatives/:id/submit` | `creatives.assign` | Alias of `POST /approvals/:id/assign` (accepts `{approverId}` or `{approverIds[]}`) |
| POST | `/creatives/submit-batch` | `creatives.assign` | `{requestId, companyId, approverId? \| approverIds[], message?}` → submits every completed draft/rejected/revision creative of that company in the request |
| GET | `/companies/:id/approvers` | visible company | Eligible approvers (company-flagged approvers first) |
| GET | `/media?companyId=&kind=&source=&status=approved|pending|rejected|draft|unused&campaignId=&tag=&q=&page=&pageSize=` | `creatives.view` anywhere | Latest live version of each item in visible companies `{items, total, page, pageSize}` |
| POST | `/media` | `media.manage` in company | multipart `file` + `data` JSON `{companyId, title?, tags?, campaignId?}` → 201. Type from magic bytes: PNG/JPEG/WebP ≤ 15 MB (re-encoded, metadata stripped), MP4/WebM ≤ 100 MB; SVG and others → 400 |
| GET | `/media/tags` | `creatives.view` | Distinct tags in visible companies |
| GET | `/media/:id` | visible | Item + versions + creatives using it |
| PATCH | `/media/:id` | `media.manage` | `{filename?, title?, notes?, tags?, campaignId? (same company)}` |
| DELETE | `/media/:id` | `media.manage` | Soft delete; **409** while a creative uses the file |
| POST | `/media/:id/versions` | `media.manage` | multipart `file` (same kind) → new version (201) |
| GET | `/media/:id/file?download=1` | visible | Streams bytes: `Cache-Control: private`, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, safe `Content-Disposition` |

## Approval workflow (Phase 5) ✅

Visibility as above (`creatives.view` in the company; otherwise 404). Decisions return the updated approval state `{approvalStatus, currentVersionNo, approvedVersionNo, assignments[], history[], comments[], can{approve, reject, assign, comment, replace, edit}}`.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/approvals?tab=mine\|pending\|revision_requested\|approved\|rejected\|draft&companyId=&q=&page=&pageSize=` | `creatives.view` | `mine` = pending creatives with a pending assignment for the caller. Items: thumbnail, sizes, version, reviewers, last event, due date |
| GET | `/approvals/summary` | `creatives.view` | `{mine, companies:[{companyId, companyName, pending, approved, rejected, revision, draft}]}` (visible companies only) |
| GET | `/approvals/history?companyId=&event=&limit=` | `creatives.view` | Append-only history entries with creative title + company |
| GET | `/approvals/:id` | visible | `{creative (as GET /creatives/:id), approval}` |
| POST | `/approvals/:id/assign` | `creatives.assign` | `{approverIds[1–10], message?, dueAt? (ISO)}` — each must be an eligible approver (active, company access, `creatives.approve`). Draft/rejected/revision → pending (resubmission reopens earlier reviewers). 409 if already approved or still generating |
| DELETE | `/approvals/:id/assignments/:userId` | `creatives.assign` | Removes a reviewer (logged) |
| POST | `/approvals/:id/approve` | `creatives.approve` | `{versionNo, feedback?}` |
| POST | `/approvals/:id/reject` | `creatives.reject` | `{versionNo, feedback (≥3 chars, required)}` |
| POST | `/approvals/:id/request-revision` | `creatives.reject` | `{versionNo, feedback (required)}` |
| | | | All decisions: 409 unless status is `pending` **and** `versionNo` is the current version (a concurrent decision also gets 409). Notifies creator + submitter; approval also notifies users with `campaigns.create` ("ready for publishing", max 25) |
| GET / POST | `/approvals/:id/comments` | view / comment* | `{body, versionNo?, parentId?, annotation?: {mediaId, x, y, w, h}}` (fractions 0–1; mediaId must be an image of that version) → 201 |
| PATCH / DELETE | `/approvals/:id/comments/:commentId` | comment* / author only | `{resolved: boolean}` · soft delete |
| POST | `/approvals/:id/replacement` | `creatives.generate`, `.approve` or `.reject` | multipart `file` (image ≤15 MB) + `data` `{role, sizeKey, fit?: true, note?}` → stored in media library and saved as a new version (revision-requested → pending) |
| GET / PATCH | `/me/notification-preferences` | signed in | `{emailNotifications}` + `emailAvailable` |

\* comment = any of `creatives.generate`, `creatives.approve`, `creatives.reject`, `creatives.assign` in the company.

`POST /members` now also returns `emailQueued` (invite link emailed when an email driver is configured).
`POST /members` and `POST /members/:id/resend-invite` return `{ inviteUrl, expiresAt, emailQueued, emailEnabled, emailTo }` — `emailEnabled: false` means no email driver is configured, so the admin must share `inviteUrl` manually. The invitation email names the inviter, the member's roles and companies, the sign-in email and the expiry date. Adding an existing active member to a company (`POST /members/assign-company`) also emails them (respecting their notification preference).

## Ad publishing from approved creatives (Phase 6) ✅ (tested against the fake Graph API)

Drafts are visible with `campaigns.view` in their company (404 otherwise) and editable/publishable with `campaigns.create`. Budgets in new campaigns/ad sets also need `budgets.manage`. Activation afterwards uses `POST /meta/actions` (`campaigns.publish` + spend confirmation).

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/publish/ready?companyId=` | `campaigns.create` | Approved creatives whose current version is the approved one (image types), with `publishedAds` and open `drafts` counts |
| GET | `/publish/drafts?status=&companyId=&limit=` | `campaigns.view` | Drafts + publishing history with Meta ad status |
| POST | `/publish/drafts` | `campaigns.create` in the creative's company | `{creativeId}` → 201 draft prefilled from the approved version (copy, link, feed + 9:16 images, the company's single ad account/Page/IG if exactly one, default tracking template). 409 if not approved at the current version |
| GET | `/publish/drafts/:id` | `campaigns.view` | `{draft, creative, assets, options{adAccounts, pages, instagramAccounts, campaigns, adSets, trackingTemplates}, currency, published, can{edit, budgets, activate}}` |
| PATCH | `/publish/drafts/:id` | `campaigns.create` | Partial `{adAccountId, pageId, instagramAccountId, campaignMode, campaignId, newCampaign, adSetMode, adSetId, newAdSet, ad{…}}`. Every id must belong to the creative's company / selected account / campaign; images must come from the approved version. 409 when published or publishing |
| DELETE | `/publish/drafts/:id` | `campaigns.create` | Soft delete (published drafts are kept) |
| POST | `/publish/drafts/:id/validate` | `campaigns.create` | `{ok, issues[{level: error\|warning\|info, field, message}]}` — approval still valid, connection/account status, Page/IG company match, campaign/ad set consistency, budget rules + permission, Special Ad Category targeting, destination URL, tracking syntax, text lengths, images, compliance flags, duplicates. No Meta calls |
| GET | `/publish/drafts/:id/preview?format=` | `campaigns.create` | Meta `act_…/generatepreviews` for the draft's creative spec (formats: `MOBILE_FEED_STANDARD`, `INSTAGRAM_STANDARD`, `INSTAGRAM_STORY`, `INSTAGRAM_REELS`, `FACEBOOK_STORY_MOBILE`, `FACEBOOK_REELS_MOBILE`, `DESKTOP_FEED_STANDARD`) → `{src}` (https *.facebook.com only). Uploads images to the ad account; creates no ad |
| POST | `/publish/drafts/:id/publish` | `campaigns.create` (+ `budgets.manage` for budgets) | Step 1 `{}` → re-validates (422 `validation_failed` with `details.issues` on errors) and returns `{status: "confirmation_required", confirmationToken, expiresAt, summary{steps[], adAccount, note}, warnings[]}`. Step 2 `{confirmationToken}` (one-time, 10 min, bound to user + exact draft content) → creates campaign/ad set (if new), uploads images, creates the creative (single image, placement-customised via `asset_feed_spec`, or carousel) and the ad — **all PAUSED** — and returns `{status: "published", draft}`. On failure: draft `failed` with Meta's message; objects already created are reused on the next publish |
| GET | `/publish/drafts/:id/objects` | `campaigns.view` | `{campaign, adSet, ad}` local mirror rows for activation controls |
| GET / POST | `/tracking-templates?companyId=` | view / `campaigns.create` (org-wide templates need it org-wide) | `{name, companyId\|null, params[{key, value}], isDefault}` |
| PUT / DELETE | `/tracking-templates/:id` | same | |

Media list adds `status=published` (files used by a creative that has a Meta ad).

## Analytics & reporting (Phase 7) ✅ (tested against the fake Graph API / fake AI)

All endpoints need `analytics.view` and only include companies where the caller holds it (unlinked ad accounts only with org-wide access). **Common filters** (query string): `days` (1–400, default 30) or `from`/`to` (YYYY-MM-DD, ≤ 400 days), `companyId`, `adAccountId`, `campaignId`, `adSetId`, `adId`, `objective`, `status` (`ACTIVE|PAUSED|ARCHIVED`), `platform` (`facebook|instagram|audience_network|messenger`), `placement` (Meta `platform_position`, e.g. `feed`, `story`, `reels`). Platform/placement filters work at campaign granularity (combining them with ad set/ad filters → 400).

Every metric row: `{key, label, currency, spend, impressions, reach, clicks, linkClicks, leads, conversions, conversionValue, engagement, videoViews, ctr, linkCtr, cpc, cpm, cpl, costPerConversion, conversionRate, frequency, roas}` (ratios `null` when the denominator is 0). **Money is never summed across currencies** — aggregates are grouped by currency. Reach/frequency are sums of daily values (approximate).

| Method | Path | Notes |
|---|---|---|
| GET | `/analytics/overview` (alias `/analytics/consolidated`) | `{range{from,to,days,prevFrom,prevTo}, currencies, mixedCurrency, totals[], previous[], series[] (by day), freshness{newest, oldest, accounts, neverSynced}, notes[]}` |
| GET | `/analytics/breakdown?by=&sort=&dir=&limit=` | `by`: `day\|week\|month\|company\|account\|campaign\|adset\|ad\|creative\|objective\|platform\|placement`; `sort`: `spend\|impressions\|clicks\|leads\|conversions\|ctr\|cpc\|cpm\|cpl\|roas\|label\|key`. Extra fields per dimension (meta_id, objective, status, company/campaign names; creatives: `creative_variation_id`, `thumbnailMediaId`, ad count) |
| GET | `/analytics/company` · `/analytics/campaign` · `/analytics/creative` | Aliases of breakdown with `by` fixed (requirements §19) |
| GET | `/analytics/options` | Filter values in scope: companies, ad accounts, campaigns, objectives, placements |
| GET | `/analytics/export.csv?by=` | `data.export`. UTF-8 BOM, formula-injection safe |
| GET | `/analytics/report.pdf` | `data.export`. PDF: summary per currency with deltas, daily spend chart, company comparison, top campaigns, top creatives, weekly table, notes |
| POST | `/analytics/assistant` | `{question 5–1000, days 1–90, companyId?}` → `{answer, highlights[{label,value}], recommendations[{type: pause\|scale_up\|reduce_budget\|refresh_creative\|test_new_creative\|adjust_targeting\|investigate\|keep, level, target, rationale, suggestedAction, confidence}], caveats[], disclaimer, provider, model, range}`. Uses the analysis provider (budget/rpm caps apply); data is limited to the caller's scope; no data → answer without an AI call. **Never changes anything.** |

Background: when `META_AUTO_SYNC_HOURS` > 0 (default 6) the worker queues `meta.sync_account` jobs for stale ad accounts (system jobs, not listed in `/ai/jobs`).

## Automation (Phase 8) ✅ (tested against the fake Graph API / fake AI)

Workflow management needs `automation.manage` (org-wide workflows: org-wide; company workflows: in that company). Out-of-scope ids → 404.

**Workflow body:** `{name 3–120, description?, companyId|null, trigger, actions[1–10], isEnabled?}`
- `trigger`: `{type:"event", event}` (`creative_request.created|creative.generated|creative.submitted|creative.approved|creative.rejected|creative.revision_requested|ad.published|approval.overdue`) · `{type:"schedule", schedule:{frequency:"daily"|"weekly"|"monthly", hour 0–23, weekday 0–6 (weekly), dayOfMonth 1–28 (monthly)}}` (UTC, on the hour) · `{type:"manual"}`
- `actions[]` (`{type, ...params}`): `notify{permissions[], userIds[], includeActor, title, body?, email}` · `submit_for_approval{}` · `create_ad_draft{}` · `sync_meta{}` · `generate_report{days, includeAiSummary}` · `analyze_performance{days, level, minSpend, zeroLeadSpend?, cplAboveAvgPct?, maxCpl?, minCtr?, minImpressions, scaleCplBelowAvgPct?, scaleMinLeads, budgetChangePct, includeAi, autoApply{pause, budgetDecrease}}`
- Creative actions need a creative event; `create_ad_draft` can't follow `creative.generated` (only approved creatives).

| Method | Path | Notes |
|---|---|---|
| GET / POST | `/automation/workflows` | List (in scope) / create. Creator becomes owner. |
| GET / PUT / DELETE | `/automation/workflows/:id` | GET includes `canEnableSpend`. PUT makes the editor the owner and **resets spend changes** if behaviour or owner changed. DELETE is soft. |
| POST | `/automation/workflows/:id/enable` | `{enabled}` |
| POST | `/automation/workflows/:id/spend` | `{enabled, acknowledge: true}` — needs `campaigns.edit` + `campaigns.publish` + `budgets.manage` in scope and an `analyze_performance` action with `autoApply`; audited |
| POST | `/automation/workflows/:id/run` | Queue a manual run → `{runId}` (202) |
| GET | `/automation/runs?workflowId=&status=&page=` | Run history (managers in scope) |
| GET | `/automation/runs/:id` | `{run{steps[], artifacts[], error}, workflowName, canManage, recommendations[]}` (managers or analytics readers in scope) |
| GET | `/automation/runs/:id/artifacts/:n` | Download a run file (PDF). Needs `analytics.view` + `data.export` over the run's **whole** scope |
| GET | `/automation/recommendations?status=&companyId=&page=` | `campaigns.view` scope. Row: `{id, kind, level, targetId, companyName, params, rationale, metrics, status, autoApplied, resultMessage, decidedByName, expiresAt}` |
| POST | `/automation/recommendations/:id/apply` | `campaigns.edit` (+ `budgets.manage` for budgets). Pause applied directly; budget changes first return `409 confirmation_required {confirmationToken, summary}`, then resend with `{confirmationToken}` |
| POST | `/automation/recommendations/:id/dismiss` | `campaigns.edit` |

Runs are `automation.run` system jobs executed by the worker as the workflow owner (permissions re-checked each run). Recommendations expire after 7 days.

---

## Planned endpoints (from PROJECT_REQUIREMENTS §19)

| Phase | Endpoints |
|---|---|
| P3 AI | `GET/POST /ai/providers`, `PATCH/DELETE /ai/providers/:key`, `POST /ai/providers/:key/test`, `POST /ai/generate-text`, `POST /ai/enhance-prompt`, `POST /ai/generate-image`, `POST /ai/generate-video`, `POST /ai/analyze-creative` |