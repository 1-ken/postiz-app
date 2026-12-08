#!/bin/sh
set -e
cd /app

# App start scripts use `dotenv -e ../../.env`; .env is dockerignored at build time.
# Compose already injects runtime env into this process — an empty file is enough.
if [ ! -f .env ]; then
  touch .env
fi

echo "Applying Prisma schema (accept-data-loss for local Docker)..."
pnpm dlx prisma@6.5.0 db push \
  --accept-data-loss \
  --schema ./libraries/nestjs-libraries/src/database/prisma/schema.prisma

echo "Starting nginx on :5000..."
nginx

echo "Starting backend / frontend / orchestrator via PM2..."
pm2 delete all >/dev/null 2>&1 || true
pnpm run --parallel \
  --filter ./apps/backend \
  --filter ./apps/frontend \
  --filter ./apps/orchestrator \
  pm2

exec pm2 logs
