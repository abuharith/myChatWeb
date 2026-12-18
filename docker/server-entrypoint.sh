#!/bin/sh
set -e

# Apply pending migrations, then start the API and its socket servers.
npx prisma migrate deploy --schema apps/server/prisma/schema.prisma
exec npx tsx apps/server/src/index.ts
