FROM node:22-alpine

WORKDIR /app

# Install dependencies for Prisma
RUN apk add --no-cache openssl

# Copy package files
COPY package*.json ./
COPY prisma/schema.prisma ./prisma/
COPY prisma.config.ts ./
# prisma.config.ts imports the platform database guard; postinstall runs `prisma generate`
COPY src/lib/platform/db-guard.ts ./src/lib/platform/

# Install dependencies
RUN npm ci

# Copy application source
COPY src ./src
# Pre-deploy migration runner (railway preDeployCommand)
COPY prisma/migrations ./prisma/migrations
COPY prisma/raw-objects.ts prisma/deploy-migrate.ts prisma/deploy-lock.ts ./prisma/
COPY analytics-db ./analytics-db
# One-off operator scripts run in the container (`railway ssh`): first admin, analytics smoke fetch, analytics backfill
COPY scripts/create-admin.ts scripts/analytics-smoke-fetch.ts scripts/analytics-backfill.ts ./scripts/
COPY public ./public
# Database server CA (public, not a secret): PGSSLROOTCERT=/app/certs/platform-db-ca.crt
COPY certs ./certs
COPY next.config.ts ./
COPY tsconfig.json ./
COPY components.json ./
COPY postcss.config.mjs ./
COPY eslint.config.mjs ./

# NEXT_PUBLIC_* values are baked in at build time, server code included (OAuth
# redirect URIs, email links). Railway passes service variables to the build only
# when the Dockerfile declares them as ARG.
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_VAPID_PUBLIC_KEY
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_VAPID_PUBLIC_KEY=$NEXT_PUBLIC_VAPID_PUBLIC_KEY

# Generate Prisma client and build. Node's default heap (4 GB) ran out during
# `next build` (2026-12-07); the larger limit applies to this step only.
RUN NODE_OPTIONS=--max-old-space-size=6144 npx prisma generate && NODE_OPTIONS=--max-old-space-size=6144 npm run build

# Expose port
EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000

# Start the application
CMD /app/node_modules/.bin/next start
