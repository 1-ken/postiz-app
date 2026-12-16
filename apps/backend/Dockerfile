# syntax=docker/dockerfile:1.7
# Build context: repository root (shared libraries/ and root package.json).

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NX_ADD_PLUGINS=false
RUN corepack enable && corepack prepare pnpm@10.6.1 --activate
WORKDIR /app

FROM base AS builder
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
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN NODE_OPTIONS="--max-old-space-size=4096" pnpm run build:backend \
 && pnpm prune --prod \
 && find node_modules -depth -type d \( -name test -o -name tests -o -name __tests__ -o -name docs \) -exec rm -rf '{}' + \
 && find node_modules -type f \( -name '*.map' -o -name '*.md' \) -delete \
 && tar -C /app -cf /tmp/app.tar \
      node_modules \
      package.json \
      pnpm-workspace.yaml \
      libraries/nestjs-libraries/src/database/prisma/schema.prisma \
      apps/backend/dist \
      apps/backend/package.json

FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    RUN_DB_PUSH=true
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g prisma@6.5.0 \
    && chown -R node:node "$(npm root -g)"
COPY --from=builder /tmp/app.tar /tmp/app.tar
RUN tar -C /app -xf /tmp/app.tar && rm /tmp/app.tar
COPY --chown=node:node var/docker/backend-entrypoint.sh /usr/local/bin/backend-entrypoint.sh
RUN chown -R -L node:node /app/node_modules/@prisma 2>/dev/null || true \
    && find /app/node_modules/.pnpm -maxdepth 4 -type d -name '@prisma' -exec chown -R node:node {} + 2>/dev/null || true
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=180s --retries=5 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/',r=>process.exit(r.statusCode<500?0:1)).on('error',()=>process.exit(1))"
ENTRYPOINT ["sh", "/usr/local/bin/backend-entrypoint.sh"]
