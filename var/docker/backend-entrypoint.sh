#!/bin/sh
set -e

if [ "${RUN_DB_PUSH}" = "true" ]; then
  ./node_modules/.bin/prisma db push \
    --skip-generate \
    --schema ./libraries/nestjs-libraries/src/database/prisma/schema.prisma
fi

exec node --experimental-require-module ./apps/backend/dist/apps/backend/src/main.js
