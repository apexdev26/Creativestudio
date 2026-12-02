# Going live — Apex Ads Platform

This package runs the whole platform on **one Linux server with Docker**: HTTPS (automatic certificate), the web app, the background worker and PostgreSQL. It's the simplest production setup for 10–50 companies. Managed alternatives are at the end.

> **Status:** these files were written and reviewed but **not executed on the development machine** (it has no Docker). Do the first deployment on a test subdomain (e.g. `staging.yourdomain.com`), run the checks in step 7, then point your real domain at it.

---

## What you need

| Item | Notes |
|---|---|
| A Linux server (VPS) | Ubuntu 24.04, **2 vCPU / 4 GB RAM / 40 GB disk** minimum (Hetzner, DigitalOcean, Lightsail, Linode… ≈ $10–25/month) |
| A domain or subdomain | e.g. `ads.yourcompany.com` — you must be able to add a DNS record |
| SSH access to the server | the provider gives you an IP, user and key/password |
| Optional now, needed later | Meta app (App ID/Secret), an email provider (SMTP or Resend), AI provider keys, an S3/R2 bucket |

---

## 1. Point the domain at the server

At your DNS provider add an **A record**: `ads.yourcompany.com → <server IP>`. Wait until `ping ads.yourcompany.com` shows the server's IP (minutes to an hour).

## 2. Prepare the server

SSH in, then install Docker and open the firewall for SSH + web only:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # log out and back in after this
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw --force enable
```

## 3. Upload and unpack

From your Windows PC (PowerShell), copy the zip to the server:

```powershell
scp .\apex-ads-platform-deploy.zip youruser@<server-ip>:~/
```

On the server:

```bash
sudo apt-get install -y unzip
mkdir -p ~/apex && cd ~/apex && unzip ~/apex-ads-platform-deploy.zip
```

## 4. Create the production settings

```bash
cp deploy/.env.production.example deploy/.env.production
chmod 600 deploy/.env.production
nano deploy/.env.production
```

Fill in at least: `DOMAIN`, `ACME_EMAIL`, `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `SESSION_SECRET`, `ENCRYPTION_KEY`.

Generate the random values on the server:

```bash
openssl rand -hex 24      # use for POSTGRES_PASSWORD and APP_DB_PASSWORD (run twice)
openssl rand -base64 32   # use for SESSION_SECRET and ENCRYPTION_KEY (run twice)
```

**Save `ENCRYPTION_KEY` and `SESSION_SECRET` in your password manager.** Without `ENCRYPTION_KEY`, stored Meta tokens, AI keys and two-step codes can't be decrypted after a restore. Never use the values from your development `.env.local`.

## 5. Start

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production up -d --build
```

The first build takes 5–10 minutes. It then:
1. starts PostgreSQL and creates the app's database role (an ordinary role, so row-level security protects stored secrets),
2. runs the database migrations,
3. starts the web app, the worker and Caddy, which fetches an HTTPS certificate for your domain.

Watch progress: `docker compose -f deploy/docker-compose.prod.yml logs -f web worker caddy` (Ctrl + C to stop watching).

## 6. First sign-in

Open `https://ads.yourcompany.com` → you're sent to **/setup** → create the organization and the Super Administrator. Because production requires two-step verification for admins, you'll then be asked to scan a QR code with an authenticator app (Google/Microsoft Authenticator, 1Password…) and save the 10 recovery codes.

## 7. Check it's healthy

```bash
curl -s https://ads.yourcompany.com/api/health/ready
```

Expect `{"status":"ok","checks":{"database":"ok","rls":"ok","worker":"ok"}}`.

From your PC (inside the project folder) run the full read-only security check:

```powershell
npm run smoke -- https://ads.yourcompany.com
```

## 8. Connect services (in this order, testing each)

1. **Email** — set `EMAIL_DRIVER`, `EMAIL_FROM` and `SMTP_URL` (or `RESEND_API_KEY`) in `deploy/.env.production`, set up SPF/DKIM for the sending domain at your email provider, then apply with the command in "Updating settings" below. Test with an invite.
2. **AI** — in the app: **AI Integrations** → add a key → **Test connection** → choose default models → set a **monthly budget**.
3. **Meta** — in developers.facebook.com add the OAuth redirect `https://ads.yourcompany.com/api/meta/oauth/callback`, put `META_APP_ID`/`META_APP_SECRET` in the settings file, apply, then **Meta Integrations** → connect. Start with a Meta **test/sandbox ad account**. Ads are always created paused; nothing spends without your confirmation.
4. **Storage (recommended)** — switch to a private Cloudflare R2 / S3 bucket with versioning (`STORAGE_DRIVER=s3` + `S3_*`). Do this *before* uploading real media; files already uploaded locally aren't moved automatically.

---

## Day-to-day operations

**Updating settings** (after editing `deploy/.env.production`):

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production up -d
```

**Installing a new version of the app:** upload the new zip, unpack it over `~/apex` (keep `deploy/.env.production`), then:

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production up -d --build
```

Migrations run automatically before the new version starts.

**Backups (do this on day one).** Nightly database dump, keeping 14 days. Run `crontab -e` and add:

```bash
30 2 * * * cd ~/apex && docker compose -f deploy/docker-compose.prod.yml exec -T db pg_dump -U postgres -Fc apex > deploy/backups/apex-$(date +\%F).dump && find deploy/backups -name 'apex-*.dump' -mtime +14 -delete
```

Copy `deploy/backups/` off the server regularly (or use your VPS provider's snapshot feature as well). With `STORAGE_DRIVER=local`, uploaded files live in the `apex-ads_uploads` Docker volume — include it in snapshots, or use S3/R2 with versioning. Practise a restore every quarter (SETUP.md §15).

**Restore a dump** (stops the app briefly):

```bash
docker compose -f deploy/docker-compose.prod.yml stop web worker
docker compose -f deploy/docker-compose.prod.yml exec -T db pg_restore -U postgres -d apex --clean --if-exists --no-owner --role=apex_app < deploy/backups/apex-YYYY-MM-DD.dump
docker compose -f deploy/docker-compose.prod.yml start web worker
```

**Logs:** `docker compose -f deploy/docker-compose.prod.yml logs --since 1h web worker`

**Status:** `docker compose -f deploy/docker-compose.prod.yml ps`

**Monitoring:** add an uptime check (UptimeRobot, Better Stack…) on `https://<domain>/api/health/ready`; optionally set `SENTRY_DSN` for error alerts.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Browser shows a certificate error | DNS doesn't point at the server yet, or ports 80/443 are blocked. Check `docker compose … logs caddy`. |
| `/api/health/ready` → `rls: degraded` | The app is connecting as a superuser. The database volume was created without the init script — see SETUP.md §15 step 1. |
| `worker: degraded` | `docker compose … logs worker`; restart with `docker compose … restart worker`. |
| "Invalid environment configuration" in logs | A required value in `deploy/.env.production` is missing or malformed (secrets must be base64 of ≥ 32 bytes). |
| Locked out of two-step verification | Another admin resets it on your member page; for the only Super Admin see SETUP.md troubleshooting. |
| Out of disk | `docker system prune -f` removes old images; check `deploy/backups` retention. |

---

## Alternative: managed hosting (no server to maintain)

Use the same `Dockerfile` on Railway, Render or Fly.io:

1. Create a **managed PostgreSQL**. Create the ordinary app role (SETUP.md §15 step 1) and use it in `DATABASE_URL`.
2. Create a **web service** from the repository/image (command `npm start`, port 3000) and a **worker service** (command `npm run worker`).
3. Add a **release/pre-deploy command** `npm run db:migrate`.
4. Set the environment variables from `deploy/.env.production.example` on both services (plus `DATABASE_URL`, `APP_URL=https://…`, `TRUSTED_PROXY_HOPS=1`, `AI_WORKER_MODE=external`, `STORAGE_DRIVER=s3` with an R2/S3 bucket — managed platforms don't keep local files).
5. Attach your domain (the platform provides HTTPS).

These platforms deploy from a Git repository, so you'd first put the code on GitHub (private repository).
