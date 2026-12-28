# VoidLink API image: Node + ffmpeg (media processing) + Prisma CLI for migrations.
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

# Install workspace dependencies from the lockfile first so code edits keep cache.
COPY package.json package-lock.json tsconfig.base.json prisma.config.ts ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci

COPY packages/shared packages/shared
COPY apps/server apps/server
# prisma and tsx are pinned in apps/server dependencies, so this generate step
# and the container start use the image's own binaries (no npx downloads).
RUN ./node_modules/.bin/prisma generate --config prisma.config.ts

COPY docker/server-entrypoint.sh /usr/local/bin/voidlink-api-entrypoint
RUN chmod +x /usr/local/bin/voidlink-api-entrypoint && chown -R node:node /app

USER node
EXPOSE 4000
ENTRYPOINT ["voidlink-api-entrypoint"]
