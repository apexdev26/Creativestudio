# Koda Creative Studio

By Bright Koda — multi-company Meta Ads management & AI creative automation platform. (Codebase name: apex-ads-platform. Branding is editable by the Super Administrator in Settings → Branding.)

© Bright Koda. Bright Koda is a brand of Swing Capital LLC.

| Doc | Purpose |
|---|---|
| [PROJECT_REQUIREMENTS.md](PROJECT_REQUIREMENTS.md) | Product specification (source of truth) |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Architecture, ADRs, UI design, limitations, deployment & costs |
| [DATABASE_DESIGN.md](DATABASE_DESIGN.md) | Schema, ER diagram, migrations |
| [API_SPECIFICATION.md](API_SPECIFICATION.md) | REST API |
| [SECURITY.md](SECURITY.md) | Security plan & controls |
| [SETUP.md](SETUP.md) | Install, configure, run, deploy |
| [deploy/DEPLOY.md](deploy/DEPLOY.md) | Step-by-step go-live on one server (Docker + automatic HTTPS), backups, updates |
| [TASK_TRACKER.md](TASK_TRACKER.md) | Roadmap & progress checklist |

Quick start:
```powershell
npm install; npm run gen:secrets; npm run dev
```
Then open http://localhost:3000 and complete the one-time organization setup.
