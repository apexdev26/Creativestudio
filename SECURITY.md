# Security Plan

Status: **✅ implemented & tested** · ⏳ planned / not built. Last reviewed in Phase 9 (2026-11-24).

## 1. Threat model (summary)
| Asset | Threats | Primary controls |
|---|---|---|
| Meta access tokens, AI API keys | theft → ad spend fraud, data exfiltration | Server-only usage, AES-256-GCM at rest, never returned by APIs, redacted from audit logs |
| Tenant data (companies, creatives, performance) | cross-tenant / cross-company access | Org + company scoping in a single authorization choke point; 404 on out-of-scope ids |
| Ad spend | accidental or malicious publishing / budget changes | Publish guard: PAUSED by default, explicit confirmation token, `campaigns.publish` / `budgets.manage` permissions, audit |
| User accounts | credential stuffing, session hijack, privilege escalation | scrypt, rate limits + lockout, httpOnly SameSite cookies, `__Host-` prefix, grant-subset rule |

## 2. Authentication ✅
- Passwords: scrypt (N=2¹⁵, r=8, p=1, 64-byte key, per-user 16-byte salt), parameters stored with hash for future upgrades; NFKC normalisation; policy ≥12 chars with letters + numbers.
- Login: generic error for unknown email/wrong password; dummy hash comparison equalises timing; 10 failures → 15-minute lockout; IP rate limit 10/15 min.
- Sessions: 256-bit random token in cookie; DB stores **HMAC-SHA256(SESSION_SECRET, token)** only. Sliding expiry (`SESSION_TTL_HOURS`, default 7 days). Deactivation deletes all sessions immediately. Logout deletes the session row.
- Cookies: `HttpOnly`, `SameSite=Lax`, `Secure` + `__Host-` prefix in production, `Path=/`.
- Invitations: one-time 256-bit tokens, hashed, 7-day expiry, previous links invalidated on resend.
- First-run setup endpoint is permanently disabled once any user exists (advisory lock prevents races).
- ⛔ P9 **Two-step verification (TOTP)**: removed in Dec 2026 at the owner's request. Sign-in is password-only; the `users.mfa_*`, `sessions.mfa_state` and `mfa_recovery_codes` columns/table remain in the schema but are unused.
- ✅ P9 **Password change** (current password required; other sessions signed out) and **reset by email** (single-use 60-min link, hashed at rest, no account enumeration, earlier links revoked, all sessions signed out; only when an email driver is configured).
- ✅ P9 **Session list & remote sign-out** (own sessions only).
- ✅ **Self sign-up with approval** (Dec 2026): `/signup` creates a `pending` account with no roles; it can't sign in until someone with `members.manage` approves it with ≥1 role (same can't-grant-beyond-own-permissions rule). Identical response for existing emails (no enumeration, existing accounts untouched), password policy enforced, 5 requests/hour per IP, audited (`member.signup_request` / `member.approve` / `member.reject`). `SELF_SIGNUP=off` disables it.
- ✅ **Sign-in email change**: needs the current password. With email delivery, it only takes effect after a single-use link (hashed at rest, 24 h) sent to the new address is confirmed by a click, and the old address is warned; without email delivery it applies after re-authentication. Admin corrections need `members.manage`, can't target yourself or anyone with more permissions, notify the old address and are audited.
- ⏳ Optional OIDC/SAML SSO, WebAuthn/passkeys, breached-password checks (not built).

## 3. Authorization & tenant isolation ✅
- All domain services call `authorize()` / `authorizeCompany()` (`src/server/modules/rbac/access.ts`) before touching data — UI hiding is cosmetic only.
- Every query is filtered by `organization_id`; company-scoped queries also by the caller's visible company set.
- Out-of-scope resources return **404** (not 403) so ids of other tenants can't be enumerated.
- Org-level permissions (`members.manage`, `roles.manage`, `companies.access_all`, …) are ignored when granted through company-scoped roles.
- **Privilege escalation guard:** a user can only grant/modify roles whose permissions they hold org-wide; cannot edit members who hold more permissions than them; organization always keeps ≥1 active Super Administrator.
- System roles are immutable; custom roles editable only with `roles.manage`.
- ✅ P9 **PostgreSQL Row-Level Security for secrets** (decision: secrets tables only — see ARCHITECTURE ADR-017). Meta tokens, AI keys and TOTP seeds moved to `secret_vault` with `ENABLE` + `FORCE ROW LEVEL SECURITY` and a policy on `current_setting('app.org_id')`. All access goes through `withOrgScope()`, which sets the org in a short transaction, so even a buggy query elsewhere can't read another organization's secrets. Requirements: the app's DB role must not be a superuser or have BYPASSRLS — checked at startup (reported as an error) and by `/api/health/ready`. Dev/test PGlite runs as a non-superuser role so the policy is exercised by the whole test suite.
- ✅ **SMTP password** (Settings → Email delivery) is stored in `secret_vault` (owner type `email_smtp`, AES-256-GCM with AAD bound to the organization) and is never returned to the browser; only users with `settings.manage` can view or change the settings (audited, including test sends). The admin-entered host must resolve to a public address in production (no requests to internal/private addresses), TLS is mandatory (STARTTLS required on 587-style ports, TLS ≥ 1.2), sender name/addresses are validated against header injection, and SMTP errors shown to admins are rewritten so they never echo credentials. Test sends are rate-limited.
- ⏳ RLS on the remaining tenant tables is **not** enabled (would require every request in an org-scoped transaction; trade-offs in ADR-017). Isolation there stays in the tested service layer.

## 4. Web security ✅
- **CSRF:** SameSite=Lax cookies + strict `Origin` check on every state-changing API request.
- **XSS:** React output escaping; no `dangerouslySetInnerHTML` with user data (only the static theme bootstrap script); URLs validated as http(s); notification links restricted to relative paths; external links use `rel="noopener noreferrer nofollow"`.
- **Headers:** `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, HSTS (production), `X-Powered-By` removed.
- ✅ P9 **Nonce-based CSP**: `src/proxy.ts` generates a per-request nonce; pages get `script-src 'self' 'nonce-…' 'strict-dynamic'` (no `'unsafe-inline'` scripts; `'unsafe-eval'` only in development), `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `upgrade-insecure-requests` in production. API responses and static assets get a stricter script-free fallback CSP. Styles still allow `'unsafe-inline'` (inline style attributes from UI/chart libraries).
- **Hydration-safe formatting:** numbers/dates are formatted with an explicit `en-US` locale so server and browser output match.
- **Open redirect:** `?next=` goes through `safeNextPath()` — same-site relative paths only; `//host`, `/\host` (browsers treat `\` as `/`) and control characters are rejected (P9 fix from the security review).
- **SQL injection:** Drizzle parameterised queries only; `LIKE` patterns escape `% _ \`.
- **Input validation:** zod schemas on every endpoint (shared with client forms); JSON body ≤1 MB.
- **Error handling:** clients get a generic 500; stack traces only in server logs.

## 5. File uploads ✅
- Type detected from **magic bytes** (PNG/JPEG/WebP); declared MIME/extension ignored; **SVG rejected** (script vector).
- Size limits (logo 2 MB) enforced before and after parsing.
- Random object keys (`org/{org}/company/{id}/logo/{uuid}.ext`); local driver has a path-traversal guard.
- Files served through an authenticated route with company access check, `nosniff`, `Cache-Control: private`.
- ✅ P4: S3-compatible private storage driver; media-library images re-encoded with sharp (metadata/polyglots stripped). See §7c. ⏳ optional malware scanning (P9).

## 5a. Branding ✅
- Only `settings.manage` (Super Administrator by default) can change the app name, company name, copyright text or logo; every change is audited.
- Text fields are plain text (no `<` `>` or control characters) and are always rendered escaped (React, escaped email templates, PDF text).
- Logos are validated by magic bytes and **re-encoded** (PNG ≤ 512 px, metadata stripped; SVG rejected). The logo is deliberately public (`/api/branding/logo`, needed before sign-in) and served with `nosniff` and a sandbox CSP; nothing else about the organization is exposed there.

## 6. Secrets management ✅ (infrastructure) / ⏳ (consumers)
- All secrets come from environment variables validated at startup (`src/server/config/env.ts`); `.env*` git-ignored; `npm run gen:secrets` creates strong values.
- `encryptSecret()/decryptSecret()` (AES-256-GCM, random 96-bit IV, auth tag, optional AAD binding to org id, version prefix for rotation) — used for Meta tokens (P2) and AI keys (P3). APIs expose only `••••last4` and status.
- Audit logger recursively redacts keys matching `password|token|secret|api_key|authorization|cookie`.
- Production: use the host's secret store (AWS Secrets Manager, Railway/Render/Fly secrets…).
- ✅ P9 **Key rotation**: set the new `ENCRYPTION_KEY` plus `ENCRYPTION_KEY_PREVIOUS`; decryption falls back to the previous key, and `npm run secrets:rotate` (dry-run first) re-encrypts every vault secret and queued email payload per organization. Remove the previous key once it reports nothing left. Tested.

## 7. Advertising safety ✅ (P2, P6, P8)
- Campaigns, ad sets, ads and duplicates are always created **PAUSED** (hard-coded server-side, not a client option).
- Activation (`status=ACTIVE`) and any budget change require a server-issued one-time `confirmationToken`: bound to user, organization, action and the SHA-256 of the canonical payload; 10-minute TTL; consumed atomically. The first call sends nothing to Meta. Tested: tokens can't be reused, used by another user, or used for a different change.
- The UI shows the exact change and a spend warning, and requires an explicit "I understand this may start or increase advertising spend" acknowledgement.
- Separate permissions: `campaigns.publish` (activate), `budgets.manage` (any budget, including budgets set at creation), `campaigns.edit` (pause/rename), `campaigns.create`.
- ✅ P8 automation spend safety (tested in `tests/automation.test.ts`):
  - Recommendations (rule-based or AI) are stored for a person to decide. Applying a pause needs `campaigns.edit`; applying a budget change also needs `budgets.manage` and the confirmation-token round trip above.
  - AI suggestions are advisory only (no target object) and can never be applied automatically.
  - Optional auto-apply is limited to **pauses and budget decreases** (increases are never automatic). It requires `allows_spend_changes=true`, switched on with an explicit acknowledgement by a user holding `campaigns.edit` + `campaigns.publish` + `budgets.manage` in the workflow's whole scope; it runs as that user through the same Meta action path (self-issued, payload-bound confirmation token), is capped at 10 changes per run, and every change is audited.
  - Editing a workflow's trigger, actions or scope, or a change of owner, resets `allows_spend_changes` to false.
  - Workflows run as their owner with permissions re-checked on every run; a deactivated owner or lost company access fails the run before any action executes. Ad drafts created by automation are never published.
  - Run files (PDF reports) are served through an access-checked route and only linked to users who hold `analytics.view` + `data.export` over the run's whole scope.
- Only the official Marketing API is used (no scraping); every write is audited including failures.

## 7a. Meta integration security ✅ (P2)
- **Tokens:** OAuth long-lived and System User tokens are AES-256-GCM encrypted with the organization id as AAD; decrypted only inside `clientFor()`. APIs return `••••last4`, expiry and permission status only. Disconnect overwrites the ciphertext with random data and revokes app permissions for OAuth users.
- **Transport:** token sent in the `Authorization: Bearer` header (never in URLs/logs); `appsecret_proof` (HMAC-SHA256 of token with the app secret) on every call when the app secret is set — enable "Require App Secret" in the Meta app settings. The app secret appears only in server-to-server OAuth exchanges.
- **OAuth CSRF:** `state` is 256-bit random, stored hashed, single-use, 10-minute TTL, and bound to the initiating user and organization; the callback requires that same logged-in user.
- **Tenant isolation:** ad accounts inherit their linked company's access; unlinked accounts are visible only to org-wide admins; out-of-scope ids → 404. Pages/Instagram accounts from another company can't be used in an ad for this company's ad account.
- **Previews:** only `https://*.facebook.com` iframe sources returned by Meta are accepted; rendered in a sandboxed iframe with `referrerpolicy=no-referrer`; CSP `frame-src` allows only `https://www.facebook.com`.
- **Exports:** CSV cells beginning with `= + - @` are prefixed to prevent formula injection.
- **Token expiry:** Meta error 190/102/463/467 marks the connection `expired` and surfaces a reauthorize prompt; the dashboard's integration health flags it.

## 7b. AI integration security ✅ (P3)
- **Keys:** AES-256-GCM with AAD = organization + provider (a ciphertext can't be moved to another org/provider); decrypted only in `loadProvider()`; responses expose `••••last4`. Keys travel in headers (`Authorization` / `x-goog-api-key`), never URLs. The Anthropic SDK is always constructed with the org's key, so it never falls back to ambient machine credentials.
- **Leonardo.Ai:** key in the RLS vault like other providers; generated images are downloaded only from `https://*.leonardo.ai` (a manipulated response can't make the server fetch internal or third-party URLs); NSFW-flagged outputs are discarded; images then go through the normal re-encode pipeline. Unofficial Midjourney "APIs" (account automation against Midjourney's terms) are deliberately not supported.
- **Spend:** monthly budget and requests-per-minute caps per provider are enforced server-side before each call; every call is recorded (including failures/refusals) so caps can't be bypassed by errors.
- **Authorization:** configuration needs `integrations.manage`; generation needs `creatives.generate` in the target company; jobs re-check the creator's *current* access at run time.
- **Prompt injection:** company profile fields and user briefs are wrapped in tags, and system prompts tell the model to treat them as data; outputs are validated against schemas and are advisory only (never auto-applied to ads or budgets).
- **Generated media** is stored under random job-scoped keys and served only through an access-checked route.
- **Compliance analysis** always carries a disclaimer that it doesn't guarantee Meta policy or legal compliance.

## 7c. Creative Studio & media security ✅ (P4)
- **Tenant isolation:** every request, creative, version and media item carries organization + company; services re-check company access and permission (`creatives.view/generate/assign`, `media.manage`) and return 404 for out-of-scope ids. Multi-company requests show each user only the companies they can see; controlling a request (cancel/retry) needs `creatives.generate` in *all* its companies. Media can only be attached to creatives of the same company.
- **Background jobs** run as the creator and re-check their current access at every step (removed access → step fails, nothing generated).
- **Uploads:** type from magic bytes (PNG/JPEG/WebP/MP4/WebM; SVG and everything else rejected); images are **decoded and re-encoded with sharp** (EXIF/GPS and other metadata stripped, polyglot payloads destroyed, 50-megapixel decode limit); size limits 15 MB image / 100 MB video; filenames sanitised; random object keys.
- **Serving:** bytes only via `/api/media/:id/file` after an access check, with `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private` and an RFC 5987 `Content-Disposition`. Storage keys are never returned by APIs.
- **Object storage:** private bucket, no ACLs or public URLs; optional SSE header; credentials from env or the SDK's default chain (IAM role). Key paths are validated (no `..`).
- **Spend:** pre-generation estimate + explicit confirmation in the UI, 200-image cap per request, provider budget/rpm caps per call. Nothing in Phase 4 publishes ads or changes budgets.
- **Approval integrity:** versions are immutable; any change to an approved creative creates a new version and resets approval to pending (approver notified). Compliance results record the version they were run on; the AI result always carries the advisory disclaimer, and manual reviews record reviewer + time.
- ⏳ Malware scanning of uploads and purge of soft-deleted objects — not built (post-launch).

## 7d. Approval workflow & email security ✅ (P5)
- **Authorization:** approve needs `creatives.approve`, reject/revision need `creatives.reject`, assigning needs `creatives.assign`, all in the creative's company (company-scoped roles respected). Reviewers can only be assigned if they're active, can access the company and hold `creatives.approve` there. Comments need a creative role in the company (viewers/analysts can read, not write); only authors delete their comments. Out-of-scope ids → 404.
- **Integrity:** decisions must name the current version and are applied with a conditional UPDATE (stale or concurrent decisions → 409). Rejection and revision requests require feedback. Approval history is append-only (app never updates/deletes `creative_approvals`), actor names are snapshotted, and every action is also in the audit log. Any change to an approved creative forces re-approval.
- **Replacement uploads** go through the same magic-byte + re-encode pipeline as the media library and are fitted to the slot size by default.
- **Email:** off unless `EMAIL_DRIVER` is set. Messages are rendered from escaped templates; links are built server-side from `APP_URL` (relative in-app paths only). Queued payloads are AES-256-GCM encrypted with a separate AAD domain (`email:<org>`) and wiped after delivery; email jobs are hidden from the jobs API. SMTP/Resend credentials come from env only. Users can opt out; deactivated users never receive email. Invite emails contain the one-time link (same single-use, hashed-at-rest token as before).
- SPF/DKIM/DMARC: configure them for the `EMAIL_FROM` domain at your provider (SETUP.md §10). ⏳ Bounce handling not built.

## 7e. Ad publishing safety ✅ (P6)
- **Only approved content ships:** drafts are created only from creatives approved at their current version, and publish re-verifies the approval at the pinned version (edits after approval block publishing). Copy changed in the wizard is flagged as not reviewed.
- **No silent spend:** every Meta object is created PAUSED (hard-coded server-side). Publishing requires a one-time token bound to the user and the exact draft content (10-min TTL, single use) issued after server-side validation; the UI shows the exact steps and needs an explicit acknowledgement. Activation is a separate action requiring `campaigns.publish` and the existing spend-warning confirmation. Setting budgets in new campaigns/ad sets requires `budgets.manage`.
- **Tenant/company integrity:** ad account, Page, Instagram account, campaign and ad set must all belong to the creative's company (and to each other); drafts are 404 outside the user's companies; viewers can read but not edit.
- **Idempotency:** a status claim (`draft|failed → publishing`) prevents double publishing; stored progress prevents duplicate Meta objects on retry.
- **Previews** accept only `https://*.facebook.com` iframe sources and render sandboxed with `no-referrer`. Tracking parameters are restricted to a safe character set.
- **Audit:** draft create/update/delete, publish success and failure (with Meta ids and progress), plus the existing Meta write audit entries for each created campaign/ad set.

## 7f. Analytics security ✅ (P7)
- **Scope:** every analytics query (overview, breakdowns, options, exports, AI assistant) is restricted in SQL to companies where the caller holds `analytics.view`; unlinked ad accounts are visible only with org-wide access. Exports additionally require `data.export`.
- **AI assistant data minimisation:** only aggregated, scoped tables are sent to the AI provider (no tokens, emails or personal data); names from Meta are wrapped as data and the system prompt ignores instructions inside them. Questions are audited; recommendations are advisory and nothing is executed — budget/status changes still need `campaigns.publish`/`budgets.manage` plus the spend confirmation.
- **Exports:** CSV cells are formula-injection safe; PDFs are generated server-side from escaped text (no HTML rendering), `Cache-Control: no-store`.
- **Scheduled sync** runs as a system job (no user context) using the stored connection; failures on expired tokens mark the connection for reauthorization and aren't retried in a loop.

## 8. Audit logging ✅
Append-only `audit_logs` (no FKs, so history survives deletions): actor, actor email snapshot, company, action, entity, previous/new value (diffed, redacted), status, IP, user agent, timestamp. Logged today: setup, login success/failure/lockout, logout, company create/update/brand/logo/status/delete, member invite/accept/update/deactivate/reactivate, company assign/unassign, role create/update/delete. Failures (e.g. bad logins) are logged with `status=failure`.

## 9. Operations
- ✅ P9 **Rate limiting** shared across instances: `RATE_LIMIT_STORE=database` (default with `DATABASE_URL`) keeps fixed-window counters in Postgres; the in-memory store (single instance) now evicts least-recently-used keys instead of clearing all buckets. If the database store errors it falls back to memory rather than blocking traffic.
- ✅ P9 **Client IP** for limits/audit comes from the proxy-appended `X-Forwarded-For` hop (`TRUSTED_PROXY_HOPS`, default 1), not the client-controlled leftmost value (security-review fix).
- ✅ P9 **Error monitoring**: `reportError()` writes structured JSON logs and, with `SENTRY_DSN`, posts Sentry envelopes directly (no SDK). Everything is scrubbed first — secret-named keys, bearer tokens, `token=`/`code=`/`state=` values, long token-like strings and email addresses; users are identified only by opaque ids. Hooked into API 500s (with `X-Request-Id` / `error.requestId`), server-rendering errors (`onRequestError`), unexpected job failures and startup checks.
- ✅ P9 **Health**: `/api/health` (liveness) and `/api/health/ready` (database, RLS enforcement, worker heartbeat) reveal no configuration details.
- **Backups:** managed Postgres with daily snapshots + point-in-time recovery (≥7 days); object-storage versioning; quarterly restore drill — runbook in SETUP.md §15. Backups contain only ciphertext for secrets, so `ENCRYPTION_KEY` (and `SESSION_SECRET`) must be stored separately in the secret manager; a backup without the key can't expose tokens.
- **Containers:** the Docker image runs as the unprivileged `node` user; secrets are injected at runtime, never baked into the image.
- **Security review (P9):** an independent code review found no high-severity issues; the six concrete findings were fixed and tested — permission-scoped lists/exports/dashboard sections, trusted-proxy IP + LRU eviction, `meta.connect` required to set company Meta ids (auto-link escalation), backslash open redirect, publish-claim race (only confirmed content is published; edits blocked while publishing), and auto-applied budget "decreases" verified against the live Meta budget (no floor that could raise spend). Minor items fixed too: storage keys removed from company DTOs, AI job visibility/idempotency scoped to user + company, tracking-template company access check, one-time links redacted from production email logs.
- Dependency hygiene: `npm audit` — production dependencies currently report **0 vulnerabilities**; 4 moderate advisories exist only in `drizzle-kit`'s dev-time tooling (not shipped).

## 10. Testing
`tests/hardening.test.ts` (P9) covers TOTP vectors and replay, MFA sign-in/enforcement/reset, recovery codes, password change/reset, session management, RLS vault isolation and key rotation, rate-limit stores, trusted IP parsing, safe redirects, CSP, error scrubbing and the security-review fixes. `tests/creatives.test.ts` covers creative/media tenant isolation (incl. another organization), upload sniffing + metadata stripping, delete-while-used protection, approver eligibility and the S3 driver's key validation. `tests/security.test.ts`, `tests/auth.test.ts`, `tests/tenancy-rbac.test.ts`, `tests/api.test.ts` cover hashing, encryption tamper detection, token hashing, redaction, upload sniffing, lockout, session expiry/revocation, single-use invites, cross-org & cross-company isolation, privilege escalation, CSRF, 401/404/422/429 paths.
