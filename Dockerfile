# syntax=docker/dockerfile:1.7
# ─────────────────────────────────────────────────────────────────────────────
# Apex Ads Platform — one image, three roles (chosen by the command):
#   web     (default)  npm start                → Next.js server on :3000
#   worker             npm run worker           → background jobs, schedules, automation
#   migrate            npm run db:migrate       → run once per deploy, before web/worker
# Secrets come from the platform's secret store as environment variables (never baked in).
# NOTE: not built on the development machine (no Docker there) — verify in CI or on the host.
# ─────────────────────────────────────────────────────────────────────────────

ARG NODE_VERSION=24-bookworm-slim

FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:${NODE_VERSION} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Build-time placeholders only so env validation passes during `next build`; real values are injected at runtime.
RUN SESSION_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))") \
    ENCRYPTION_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))") \
    npm run build \
 && npm prune --omit=dev --no-audit --no-fund

FROM node:${NODE_VERSION} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
# Run as the unprivileged `node` user.
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/next.config.ts /app/tsconfig.json ./
COPY --from=build --chown=node:node /app/drizzle ./drizzle
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/src ./src
# Writable uploads folder for STORAGE_DRIVER=local on a single server (mount a volume here);
# with STORAGE_DRIVER=s3 it stays empty.
RUN mkdir -p /app/.data/uploads && chown -R node:node /app/.data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "start"]
