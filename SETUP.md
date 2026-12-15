# Setup Guide

## Prerequisites
- **Node.js ≥ 20.11** (developed on Node 24) and npm.
- No database install needed for local development — an embedded PostgreSQL (PGlite) is used automatically when `DATABASE_URL` is empty.
- For staging/production: PostgreSQL 15+ (Supabase, Neon, RDS…).

## 1. Install
```powershell
npm install
```

## 2. Configure environment
```powershell
npm run gen:secrets
```
This creates `.env.local` from `.env.example` with a fresh `SESSION_SECRET` and `ENCRYPTION_KEY` (it never overwrites an existing `.env.local`).

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `APP_URL` | yes | `http://localhost:3000` | Public origin; CSRF origin check & invite links |
| `DATABASE_URL` | prod | empty → PGlite | PostgreSQL connection string |
| `PGLITE_DIR` | no | `./.data/pglite` | Embedded dev DB location |
| `SESSION_SECRET` | yes | — | base64 ≥32 bytes; HMAC key for session/invite token hashes |
| `ENCRYPTION_KEY` | yes | — | base64 32 bytes; AES-256-GCM key for stored credentials. **Losing it makes stored tokens/keys unreadable.** |
| `SESSION_TTL_HOURS` | no | `168` | Sliding session lifetime |
| `STORAGE_DRIVER` | prod: `s3` | `local` | `local` (disk, dev only) or `s3` |
| `LOCAL_STORAGE_DIR` | no | `./.data/uploads` | Local uploads (dev) |
| `S3_BUCKET` | when `s3` | — | Private bucket name |
| `S3_REGION` | no | `us-east-1` | AWS region (`auto` for Cloudflare R2) |
| `S3_ENDPOINT` | non-AWS | — | e.g. `https://<account>.r2.cloudflarestorage.com`, MinIO URL |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | no | — | Set both, or neither to use the SDK's default chain (IAM role) |
| `S3_FORCE_PATH_STYLE` | no | `false` | `true` for MinIO / some S3-compatibles |
| `S3_KEY_PREFIX` | no | — | Optional folder prefix inside the bucket |
| `S3_SSE` | no | — | `AES256` or `aws:kms` (AWS); leave empty for R2 |
| `META_APP_ID`, `META_APP_SECRET`, `META_GRAPH_API_VERSION`, `META_OAUTH_REDIRECT_URI` | P2 | — | Meta Marketing API |
| `AI_WORKER_MODE` | no | inline (PGlite) / external (Postgres) / serverless (Vercel) | Where background jobs run |
| `WORKER_SERVERLESS_CONCURRENCY` | no | 2 | serverless mode: max jobs running at once |
| `CRON_SECRET` | no (Vercel: yes) | — | Bearer secret for `GET /api/cron/worker` (≥ 32 chars) |
| `META_AUTO_SYNC_HOURS` | no | `6` | Background Meta re-sync interval; `0` disables |
| `WORKER_POLL_MS` | no | `3000` | Worker polling interval |
| `EMAIL_DRIVER` | no | `none` | `none` · `log` (dev: prints emails to the server log) · `smtp` · `resend` |
| `EMAIL_FROM` | smtp/resend | — | e.g. `Apex Ads <no-reply@yourdomain.com>` (use a domain with SPF/DKIM set up) |
| `SMTP_URL` | smtp | — | `smtps://user:pass@smtp.example.com:465` or `smtp://user:pass@host:587` (STARTTLS) |
| `RESEND_API_KEY` | resend | — | Resend API key |
| `REDIS_URL` | no | — | Reserved for shared API rate limiting (not required) |
| `SENTRY_DSN` | P9 | — | Error monitoring |

AI provider keys are **not** env vars — they're entered in-app (AI Integrations, Phase 3) and stored encrypted per organization.

## 3. Database
- **Local (PGlite):** migrations apply automatically when the app starts. You can also run `npm run db:migrate` (stop `npm run dev` first; a file-backed PGlite can be opened by only one process).
- **PostgreSQL:** set `DATABASE_URL`, then run:
```powershell
npm run db:migrate
```
- Changing the schema: edit `src/server/db/schema/*`, then `npm run db:generate` to create a new SQL migration in `drizzle/`, and commit it. Never edit an applied migration.

## 4. Run
```powershell
npm run dev
```
Open http://localhost:3000 → you'll be sent to **/setup** (first run only) to create the organization and Super Administrator. After that, `/setup` is permanently disabled.

Optional demo data (clearly labelled `[DEMO]`, `is_demo = true`, refused in production):
```powershell
npm run db:seed:demo
```
(stop the dev server first when using PGlite).

## 5. Quality checks
```powershell
npm run typecheck
```
```powershell
npm test
```
```powershell
npm run build
```
Tests run against an isolated in-memory PostgreSQL (PGlite) with real migrations — no setup required.

## 6. Inviting team members
Team & Members → **Invite member** → choose roles and companies. If email is configured (§10) the link is emailed; it's also shown once so you can share it securely yourself. The link expires in 7 days; "Generate new invitation link" on the member page invalidates the old one.

## 7. Connecting Meta (Phase 2)

There are two ways to connect. You can use either or both.

**A. System User token (recommended for agencies, no app review needed for your own Business Manager assets)**
1. Business Settings → Users → System users → add a system user (Admin) → Assign assets: the ad accounts (Manage campaigns) and Pages.
2. Generate token for your Meta app with permissions `ads_management`, `ads_read`, `business_management`, `pages_show_list`, `pages_read_engagement`, `pages_manage_ads`, `instagram_basic`.
3. In the app: Meta Integrations → **Add System User token** → paste. It's verified with Meta, encrypted, and assets are discovered.

**B. Facebook Login (OAuth)**
1. developers.facebook.com → create a Business app; add **Facebook Login for Business** and **Marketing API**.
2. Add the redirect URI shown on the Meta Integrations page (default `{APP_URL}/api/meta/oauth/callback`) to *Valid OAuth Redirect URIs*.
3. Set in `.env.local` / server env: `META_APP_ID`, `META_APP_SECRET`, optionally `META_LOGIN_CONFIG_ID` (Login for Business configuration) and `META_GRAPH_API_VERSION` (default `v26.0`; check Meta's changelog for sunsets).
4. Enable **Require App Secret** in the app's advanced settings (the platform sends `appsecret_proof`).
5. Restart, then Meta Integrations → **Connect with Facebook**.
6. To manage ad accounts you don't own: complete Business Verification and App Review for Advanced Access to the permissions above. In Development mode only app admins/developers/testers can connect.

After connecting:
- Link each ad account, Page and Instagram account to a company (auto-linked if the company profile records the same ID).
- Click **Sync campaigns** per ad account. Sync is manual until the Phase 3 worker adds scheduling.
- Everything you create is **PAUSED**. Activating or changing budgets asks for explicit confirmation.

**Testing safely:** use a Meta test/sandbox ad account where possible. Nothing in the automated test suite contacts Meta (a fake Graph API is used).

**Local UI check without Meta:** `scripts/e2e-seed.ts` seeds an isolated DB with fake (clearly labelled) Meta data:
```powershell
$env:PGLITE_DIR='./.data/e2e'; $env:E2E_PASSWORD='<choose a local password>'; npx tsx --conditions=react-server scripts/e2e-seed.ts
```
Set `$env:LOCAL_STORAGE_DIR='./.data/e2e-uploads'` too. The seed also creates a fake OpenAI key and a completed, clearly labelled `[E2E fake]` creative request with locally rendered images. Then start the `apex-e2e` configuration in `.claude/launch.json` (port 3005, separate build dir, **worker off** so queued generations never call a provider) and sign in as `owner@e2e.test`. The fake token can't call Meta, so don't use Sync/Preview/confirm there. Delete `.data/e2e`, `.data/e2e-uploads` and `.next-e2e` when done.

## 8. Connecting AI providers (Phase 3)

ChatGPT Plus, Claude Pro or Gemini app subscriptions do **not** include API access. You need developer API keys with billing enabled:
- Anthropic: platform.claude.com → API keys
- OpenAI: platform.openai.com → API keys
- Google Gemini: aistudio.google.com → Get API key
- Leonardo.Ai (images only): in the Leonardo app open **API Access** → buy API credits → **Create New Key** (web-app plans don't include API access). In AI Integrations paste the key, click **Test connection**, pick a default image model (e.g. `nano-banana-2`) and tick **Default provider** if Leonardo should make your ad images. Set an image price per model in the Models table if you want the monthly budget cap to apply (Leonardo bills in API credits).
- Midjourney and invideo can't be connected: neither offers an official server-side API (see TASK_TRACKER). Upload videos made in invideo to the Media Library instead.

In the app: **AI Integrations → Providers** → paste the key → **Connect** → **Test connection** (lists the models your key can use) → pick a default model per task (text / image / analysis) → optionally set a monthly budget and requests/minute cap → mark one provider as default. Companies can override the provider in their profile ("Preferred AI provider").

Then try it in **AI Integrations → Playground**. Image generation runs as a background job. Track it in **Jobs**.

**Background worker**
- Local dev with embedded PGlite: nothing to do. The worker runs inside `npm run dev` (log line `[worker] started`).
- With `DATABASE_URL` (staging/production): run the web app **and** at least one worker process:
```powershell
npm run worker
```
  Set `AI_WORKER_MODE=inline` only if you deliberately want the web process to run jobs; `off` disables processing.
- On **Vercel** (no long-running processes) the mode defaults to `serverless`: after every successful API write, and on every
  status poll from pages showing running work (`POST /api/ai/worker/kick`), one queued job is processed in the background of
  that request (`after()`), with at most `WORKER_SERVERLESS_CONCURRENCY` jobs running at once. Set the project's function
  max duration to 300 s. `vercel.json` schedules `GET /api/cron/worker` daily (Hobby plans allow one run a day) for
  maintenance, scheduled Meta syncs and automations; set `CRON_SECRET`. Jobs therefore only advance while someone is using
  the app — for unattended processing (scheduled automations at their exact time) run `npm run worker` on an always-on host.

## 9. Creative Studio & Media Library (Phase 4)

Prerequisites: an AI provider with a default **text** model and, for image creatives, a default **image** model (OpenAI or Gemini; redesigns need one of these because Anthropic has no image output). Set the image price in **AI Integrations → Models & pricing** to see cost estimates.

1. **AI Creative Studio** → write one prompt (optionally **Enhance prompt**, review, **Use this prompt**; **Save** keeps it for reuse).
2. Select companies in the grid (badges show brand-profile completeness and Meta status: fill in logo, colors, tone, website and description for company-specific results).
3. Choose type, sizes (presets or custom), variations, styles, provider/model (optional), logo overlay, compliance check and auto-submit to approvers.
4. **Review & generate** shows the planned copy/image calls and estimated image cost; nothing runs until you click **Generate**.
5. Progress appears in the request page (auto-refreshing). Open a creative to edit copy (new version), regenerate images, replace an image from the library, restore versions, run an AI compliance check, record a manual review, or send it for approval.

Generated files land in the company's **Media Library** (source "AI generated"), where you can also upload images/videos, tag, rename, add versions, download and delete (blocked while a creative uses the file).

**Storage for production:** set `STORAGE_DRIVER=s3` and the `S3_*` variables (§2). Example for Cloudflare R2:
```powershell
# .env / host secrets
# STORAGE_DRIVER=s3
# S3_BUCKET=apex-media
# S3_REGION=auto
# S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
# S3_ACCESS_KEY_ID=...   S3_SECRET_ACCESS_KEY=...
```
Keep the bucket private (no public access); the app streams files through access-checked routes. Files already stored on local disk are not migrated automatically — copy `.data/uploads/` into the bucket under the same keys (and `S3_KEY_PREFIX` if used) before switching.

**Image processing** uses `sharp` (prebuilt binaries for Windows/macOS/Linux x64/arm64 install automatically; on Alpine use the musl build).

## 10. Approvals & email notifications (Phase 5)

**Who can do what:** give reviewers the **Approver** role (approve/reject) and assign them to their companies (tick "approver" on the company to make them the default for auto-submission). Creative Managers / Marketing Managers send creatives for approval; Advertisers are notified when a creative is approved ("ready for publishing").

**Flow:** Creative Studio or a creative page → *Send for approval* (choose reviewers, optional message and due date) → reviewers see it in **Creative Approval Center → My queue** → open the review page → comment, draw annotations on the image, compare versions, upload a replacement, then **Approve / Request revision / Reject** (feedback required for the last two). Edits to an approved creative or a new version after a revision request automatically send it back to the reviewers.

**Email (optional):** in-app notifications always work. Emails (invitations, password resets, notifications) can be set up in two ways — the first one that is configured wins:

1. **In the app — Settings → Email delivery** (Super Administrator): SMTP server, port, encryption (STARTTLS 587 / SSL 465), username, password, from address/name and reply-to, with quick-setup buttons for Gmail/Google Workspace, Microsoft 365, Zoho, Postmark, Resend, SendGrid and Amazon SES and a **Send test email** button. The password is stored encrypted in the secret vault. Nothing to redeploy. On Vercel use port 587 or 465 (outbound port 25 is commonly blocked).
2. **Environment variables** (e.g. Vercel → Project → Settings → Environment Variables, then redeploy) — used when nothing is saved in Settings or the saved settings are switched off:
```powershell
# .env / host secrets
# EMAIL_DRIVER=smtp
# EMAIL_FROM=Apex Ads <no-reply@yourdomain.com>
# SMTP_URL=smtps://user:app-password@smtp.gmail.com:465
```
(or `EMAIL_DRIVER=resend` + `RESEND_API_KEY`; `EMAIL_DRIVER=log` prints emails in dev). Emails are sent by the background worker, so it must be running. Each user can turn email off on the Notifications page. Set up SPF/DKIM for the sending domain or messages may land in spam.

## 11. Publishing ads from approved creatives (Phase 6)

Prerequisites: a Meta connection with `ads_management` (+ `pages_manage_ads`), the company's ad account and Facebook Page (and optionally Instagram account) **linked to the company** in Meta Integrations, and the account synced so existing campaigns/ad sets appear.

1. **Ad Publishing** (or *Create Meta ad* on an approved creative's review page) → **Create ad**.
2. Pick account/Page/Instagram, then an existing campaign + ad set or create new ones (budgets need the *Manage budgets* permission).
3. Adjust copy, destination URL and tracking (choose a template or *Use standard UTM*; save your own templates). Choose the feed image and, optionally, the 9:16 image used for Stories/Reels.
4. **Validate**, look at Meta's placement previews, then **Review & publish (paused)** → confirm the listed steps.
5. The ad, ad set and campaign appear in Meta Ads Manager (this app) as PAUSED. Use **Activate…** for each (spend warning + confirmation) when you're ready; Meta reviews new ads before delivery.

**Test safely:** use a Meta test/sandbox ad account first. If publishing fails part-way (e.g. Meta rejects an image), fix the issue and publish again — already-created objects are reused.

## 12. Analytics & reporting (Phase 7)

- **Data:** analytics read what has been synced from Meta. The worker re-syncs every connected ad account automatically when its data is older than `META_AUTO_SYNC_HOURS` (default `6`; set `0` to disable and sync manually). Each sync pulls 30 days of daily account, campaign, ad and placement insights.
- **Analytics & Reporting page:** date range (7/14/30/90 days or custom), company, ad account, campaign, objective, status, platform and placement filters; KPI cards with change vs the previous period; daily chart; breakdowns by company, campaign, ad set, ad, creative, placement, objective, week, month and day; tick rows to compare them in a chart.
- **Exports:** *Export CSV* (current breakdown) and *PDF report* need the *Export data* permission.
- **AI assistant:** needs an AI provider with a default **analysis** model (AI Integrations). Each question is one provider call (counts toward the provider's budget/rpm caps). It only sees aggregated data for companies you can access and never changes campaigns.

## 13. Automation (Phase 8)

- **Requires the worker** (`AI_WORKER_MODE=inline` in dev, or `npm run worker`): runs and schedules are executed by background jobs. Without a worker, runs stay *queued*.
- **Automation page:** start from a template (A–E) or a blank workflow; pick a trigger (an app event, a daily/weekly/monthly schedule in **UTC**, or manual only), the actions and the company scope. Workflows run with the permissions of the last person who saved them.
- **Recommendations:** the *Analyse performance* action creates recommendations (pause, budget decrease/increase, refresh creative, investigate). Apply or dismiss them on the Recommendations tab; budget changes ask for confirmation. Nothing is changed in Meta unless a person applies it — or, optionally, *Automatic changes* is switched on for that workflow by a user with publish + budget permissions (pauses and budget decreases only, max 10 per run; switched off again whenever the workflow is edited).
- **Local browser testing:** `.claude/launch.json` has `apex-e2e-worker` (port 3006, inline worker, Meta auto-sync off) for trying runs on the isolated e2e database seeded by `scripts/e2e-seed.ts` (fake, labelled data).

### Approval deadlines, media retention, performance (post-roadmap)
- **Review due dates:** when a reviewer is assigned with a due date, the worker reminds them `APPROVAL_REMINDER_HOURS` before (default 24; `0` = no reminder) and, once overdue, notifies them and escalates to whoever assigned it plus users who can assign reviews in that company (in-app; email too when configured). Workflows can react with the trigger **"Approval is overdue"**.
- **Deleted media:** files deleted in the Media Library are kept for `MEDIA_PURGE_DAYS` (default 30, `0` = forever) and then permanently removed from storage — never while a creative version, a newer file version or an ad draft still uses them.
- **Benchmark:** `npm run bench` (or `npm run bench -- --small`) loads synthetic fake data into a throwaway in-memory database and prints timings of the heaviest queries — run it before/after index changes.

### Branding
The app ships as **Koda Creative Studio** by **Bright Koda** with the Bright Koda logo and the footer "© <year> Bright Koda. Bright Koda is a brand of Swing Capital LLC.". The Super Administrator can change all of it in **Settings → Branding** (app name, company name, copyright text, logo upload / back to default). Changes apply immediately to the header, sign-in pages, browser tab, footer, emails and PDF reports.

## 14. Account security (Phase 9)

- **Two-step verification:** removed (Dec 2026). Sign-in is email + password only.
- **Create an account (self sign-up):** the sign-in page links to `/signup`. The new account is *pending*: it can't sign in and has no roles. Everyone with *Manage members* gets a notification; open **Team → the member → pick roles → Approve** (or *Reject*). Turn it off with `SELF_SIGNUP=off`.
- **Name & sign-in email:** *Account security* → *Profile & sign-in email*. Changing the email needs your current password. With email configured, a confirmation link goes to the new address; without it, the change applies immediately. Admins can correct a member's email on the member page.
- **Passwords:** *Account security* → change password (signs out your other devices). *Forgot your password?* on the sign-in page emails a one-time link (60 minutes) — needs an email driver (§10); without one, ask an admin.
- **Sessions:** *Account security* lists signed-in devices; sign out one or all others.

## 15. Production deployment (Phase 9 runbook)

> Status: the Docker image, compose stack and CI workflow are written but **were not run on the development machine** (no Docker, git or Postgres there). Run them once in CI/staging before production.

**Architecture:** one Docker image, three commands — `npm start` (web, port 3000), `npm run worker` (jobs, schedules, automation; run ≥1), `npm run db:migrate` (once per deploy, before web/worker). Managed PostgreSQL + private S3-compatible bucket. Redis is not needed (queue and rate limits use Postgres).

1. **Database.** Create a database and an **ordinary** login role for the app — not a superuser, no `BYPASSRLS` (otherwise Row-Level Security on the secret vault is silently skipped):
   ```sql
   CREATE ROLE apex_app LOGIN PASSWORD '<strong password>' NOSUPERUSER NOBYPASSRLS;
   GRANT CONNECT, CREATE ON DATABASE apex TO apex_app;
   GRANT USAGE, CREATE ON SCHEMA public TO apex_app;
   ```
   Use it for both migrations and the app (`DATABASE_URL=postgres://apex_app:…@host:5432/apex?sslmode=require`). The startup log and `GET /api/health/ready` report `rls: ok` only when RLS is really enforced.
2. **Object storage.** Private bucket with versioning on; `STORAGE_DRIVER=s3` + `S3_*` (§9). No public access, no ACLs.
3. **Secrets** (host secret manager, never in the image or repo): `APP_URL` (https), `SESSION_SECRET`, `ENCRYPTION_KEY` (fresh values from `npm run gen:secrets`), `DATABASE_URL`, `S3_*`, optional `EMAIL_*`, `META_*`, `SENTRY_DSN`, `APP_ENVIRONMENT`, `APP_RELEASE` (e.g. git SHA). Set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the app (1 for a typical load balancer / platform edge).
4. **Build & release:**
   ```powershell
   docker build -t apex-ads:<version> .
   ```
   Deploy order: run the image with `npm run db:migrate` → roll out web (`npm start`) and worker (`npm run worker`) with the same env.
5. **Verify** (read-only, no credentials):
   ```powershell
   npm run smoke -- https://your-app.example.com
   ```
   Checks health/readiness (DB, RLS, worker), nonce CSP, security headers, auth gates and CSRF rejection.
6. **First sign-in:** `/setup` creates the organization and Super Administrator, who is asked to set up two-step verification immediately (production default).

**CI:** `.github/workflows/ci.yml` runs typecheck, tests, production build, `npm audit --omit=dev`, migrations against Postgres 17 as a non-superuser role (asserting RLS is on), and a Docker build. It activates once the code is pushed to GitHub (no git repository yet).

**Single-server production (simplest go-live):** `deploy/docker-compose.prod.yml` + `deploy/Caddyfile` + `deploy/.env.production.example` — Caddy (automatic HTTPS), web, worker, migrations and PostgreSQL on one VPS. Step-by-step guide: [deploy/DEPLOY.md](deploy/DEPLOY.md).

**Local production-like stack:** `docker-compose.yml` (Postgres + MinIO + migrate + web + worker; the DB init script creates the non-superuser role).

### Backups & restore
- **Database:** managed Postgres with daily snapshots and point-in-time recovery for ≥ 7 days (AWS RDS / Cloud SQL / Neon / Supabase all provide this). For an extra logical copy:
  ```powershell
  pg_dump --format=custom --no-owner --file apex-$(Get-Date -Format yyyyMMdd).dump $env:DATABASE_URL
  ```
  Store dumps encrypted in a separate account/bucket with a retention policy.
- **Object storage:** bucket versioning + lifecycle rule (e.g. keep non-current versions 30 days); optional cross-region replication.
- **Keys:** `ENCRYPTION_KEY` and `SESSION_SECRET` live only in the secret manager — back them up there (versioned). Without `ENCRYPTION_KEY`, restored Meta tokens / AI keys / MFA seeds can't be decrypted (by design); users would reconnect Meta/AI and re-enrol MFA.
- **Restore drill (quarterly):** restore the latest snapshot to a new instance → point a staging deploy at it (`DATABASE_URL`) with the same `ENCRYPTION_KEY` → `npm run db:migrate` → `npm run smoke -- <staging url>` → sign in (two-step verification working proves the MFA seeds decrypt) → AI Integrations → *Test connection* on one provider (one listing call; proves API keys decrypt) → record the time taken.
  ```powershell
  pg_restore --no-owner --role=apex_app --dbname $env:RESTORE_DATABASE_URL apex-YYYYMMDD.dump
  ```

### Rotating the encryption key
1. `npm run gen:secrets` → take the new `ENCRYPTION_KEY`.
2. Deploy with `ENCRYPTION_KEY=<new>` and `ENCRYPTION_KEY_PREVIOUS=<old>` (everything keeps working; old values decrypt with the previous key).
3. Re-encrypt (from a worker/one-off container with the same env):
   ```powershell
   npm run secrets:rotate -- --dry-run
   ```
   ```powershell
   npm run secrets:rotate
   ```
4. When it reports 0 to re-encrypt and no failures, remove `ENCRYPTION_KEY_PREVIOUS` and redeploy.

### Monitoring
- Logs are JSON lines in production (`LOG_FORMAT=json`), with `requestId`, route, user/org ids — never tokens, cookies or email addresses.
- With `SENTRY_DSN`, unexpected errors (API 500s, rendering errors, failing jobs, startup problems such as "RLS not enforced") go to Sentry, scrubbed. 500 responses include `error.requestId` to match support reports with logs.
- Uptime monitor: `GET /api/health/ready` every minute; alert on non-200 or `status: degraded` (e.g. worker heartbeat stale > 2 min).
## Troubleshooting
| Symptom | Fix |
|---|---|
| `Invalid environment configuration` | Run `npm run gen:secrets` or fix the listed variable in `.env.local`. |
| PGlite "database is locked"/open errors in scripts | Stop `npm run dev` before running `db:migrate` / `db:seed:demo`. |
| Redirect loop to `/login` | Clear cookies for localhost; ensure `APP_URL` matches the URL in your browser (CSRF origin check). |
| Want a fresh local DB | Stop the server and delete `.data/` (all local data is lost). |
| `/api/health/ready` shows `rls: degraded` | The database role is a superuser or has BYPASSRLS, or migrations haven't run. Use an ordinary role (§15). |
