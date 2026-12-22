#!/usr/bin/env bash
# Restores a database dump (and optional media archive) into the compose stack.
# This overwrites the live database. Pass --yes to skip the prompt.
# Usage: scripts/restore.sh [--yes] <db-dump> [media-archive]
set -euo pipefail
cd "$(dirname "$0")/.."

yes=0
if [ "${1:-}" = "--yes" ]; then
  yes=1
  shift
fi
dump="${1:-}"
media="${2:-}"
if [ -z "$dump" ] || [ ! -f "$dump" ]; then
  echo "Usage: scripts/restore.sh [--yes] <db-dump> [media-archive]" >&2
  exit 1
fi
if [ -n "$media" ] && [ ! -f "$media" ]; then
  echo "Media archive not found: $media" >&2
  exit 1
fi

if [ "$yes" -ne 1 ]; then
  printf 'This replaces the live database with %s. Continue? [y/N] ' "$dump"
  read -r answer
  case "$answer" in
    y|Y|yes|YES) ;;
    *) echo "Cancelled."; exit 1 ;;
  esac
fi

echo "Stopping web and api"
scripts/prod-compose.sh stop web api >/dev/null 2>&1 || true
scripts/prod-compose.sh up -d postgres redis minio

echo "Restoring database"
scripts/prod-compose.sh exec -T postgres pg_restore --clean --if-exists --no-owner -U voidlink -d voidlink < "$dump"

echo "Applying pending migrations"
scripts/prod-compose.sh run --rm --entrypoint /app/node_modules/.bin/prisma api migrate deploy --schema apps/server/prisma/schema.prisma

if [ -n "$media" ]; then
  echo "Restoring media volume"
  abs_media="$(cd "$(dirname "$media")" && pwd)/$(basename "$media")"
  docker run --rm -v voidlink_media-data:/data -v "$abs_media":/restore:ro alpine \
    sh -c 'rm -rf /data/* && tar xzf /restore -C /data'
fi

echo "Starting the stack"
scripts/prod-compose.sh up -d
echo "Restore finished."
