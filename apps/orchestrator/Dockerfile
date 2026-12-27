# syntax=docker/dockerfile:1.7
# Build context: repository root (shared libraries/ and root package.json).

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NX_ADD_PLUGINS=false
RUN corepack enable && corepack prepare pnpm@10.6.1 --activate
WORKDIR /app

FROM base AS dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
      g++ make python3 ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
# Copy manifests and postinstall inputs first so pnpm install stays cached across source-only edits.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/commands/package.json ./apps/commands/package.json
COPY apps/extension/package.json ./apps/extension/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY apps/frontend/scripts/fetch-gtm.mjs ./apps/frontend/scripts/fetch-gtm.mjs
COPY apps/orchestrator/package.json ./apps/orchestrator/package.json
COPY apps/sdk/package.json ./apps/sdk/package.json
COPY libraries/nestjs-libraries/src/database/prisma/schema.prisma ./libraries/nestjs-libraries/src/database/prisma/schema.prisma
RUN --mount=type=cache,id=postiz-pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store

# Prepare runtime modules once per dependency change, independently of compilation.
FROM dependencies AS modules
RUN find node_modules -type f \( -name '*.map' -o -name '*.md' \) -delete

FROM dependencies AS builder
COPY tsconfig*.json ./
COPY libraries/ ./libraries/
COPY apps/backend/ ./apps/backend/
COPY apps/orchestrator/ ./apps/orchestrator/
RUN NODE_OPTIONS="--max-old-space-size=4096" pnpm run build:orchestrator

FROM base AS runner
ENV NODE_ENV=production \
    ORCHESTRATOR_PORT=3002
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=modules /app/node_modules ./node_modules
COPY package.json pnpm-workspace.yaml ./
COPY apps/orchestrator/package.json ./apps/orchestrator/package.json
COPY --from=builder /app/apps/orchestrator/dist ./apps/orchestrator/dist
USER node
EXPOSE 3002
HEALTHCHECK --interval=15s --timeout=5s --start-period=180s --retries=5 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.ORCHESTRATOR_PORT||3002)+'/',r=>process.exit(r.statusCode<500?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "--experimental-require-module", "./apps/orchestrator/dist/apps/orchestrator/src/main.js"]
