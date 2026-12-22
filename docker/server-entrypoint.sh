#!/bin/sh
set -e

# Run only binaries that are already in the image (prisma and tsx are pinned
# production dependencies). Nothing is downloaded at start-up, so a restart
# works without internet access.
./node_modules/.bin/prisma migrate deploy --schema apps/server/prisma/schema.prisma
exec node --import tsx apps/server/src/index.ts
