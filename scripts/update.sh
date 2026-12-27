#!/usr/bin/env bash
# One command to update a hosted VoidLink stack.
# Takes a backup, pulls the newest code fast-forward only, rebuilds and restarts
# the stack, waits for the API to be healthy, then runs scripts/smoke.sh.
# If the health check or smoke test fails, the previous api/web images are
# restored. This script never touches .env.production and never runs
# scripts/generate-secrets.mjs.
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="${ENV_FILE:-.env.production}"
HEALTH_URL="${VOIDLINK_HEALTH_URL:-http://127.0.0.1:8080/v1/health}"
HEALTH_TIMEOUT="${VOIDLINK_HEALTH_TIMEOUT:-180}"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"

say() { printf '\n==> %s\n' "$1"; }
die() { printf '\nUpdate stopped: %s\n' "$1" >&2; exit 1; }

say "1/7 Checking the working tree and secrets file"
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  die "There are uncommitted changes to tracked files. Commit or stash them first."
fi
if [ ! -f "$ENV_FILE" ]; then
  die "Missing $ENV_FILE. This script never creates or changes secrets."
fi

say "2/7 Backing up the database and media first"
scripts/backup.sh

say "3/7 Saving the current images so they can be restored if the update fails"
old_api="$(scripts/prod-compose.sh images -q api 2>/dev/null | head -n 1 || true)"
old_web="$(scripts/prod-compose.sh images -q web 2>/dev/null | head -n 1 || true)"
can_rollback=0
if [ -n "$old_api" ] && [ -n "$old_web" ]; then
  docker tag "$old_api" "voidlink-api:rollback-$stamp"
  docker tag "$old_web" "voidlink-web:rollback-$stamp"
  can_rollback=1
else
  echo "No previous api/web image found; a rollback will not be possible for this first update."
fi

say "4/7 Pulling the newest code (fast-forward only)"
git pull --ff-only

say "5/7 Rebuilding the images and restarting the stack"
scripts/prod-compose.sh up -d --build

wait_healthy() {
  local deadline=$(( $(date +%s) + HEALTH_TIMEOUT ))
  while true; do
    if curl -fsS --max-time 5 "$HEALTH_URL" >/dev/null 2>&1; then return 0; fi
    if [ "$(date +%s)" -ge "$deadline" ]; then return 1; fi
    sleep 3
  done
}

rollback() {
  printf '\nUpdate failed: %s\n' "$1" >&2
  if [ "$can_rollback" -ne 1 ]; then
    echo "No saved images to roll back to. The stack may need manual repair. Logs: scripts/prod-compose.sh logs api" >&2
    exit 1
  fi
  echo "Rolling back to the previous images..."
  docker tag "voidlink-api:rollback-$stamp" voidlink-api:latest
  docker tag "voidlink-web:rollback-$stamp" voidlink-web:latest
  scripts/prod-compose.sh up -d --no-build
  if wait_healthy; then
    echo "Rolled back. The old images are running again."
    echo "The code and database migrations are not rolled back. See docs/OWNER-GUIDE.md."
  else
    echo "Rolled back the images, but the API still does not answer at $HEALTH_URL. Check: scripts/prod-compose.sh logs api" >&2
  fi
  exit 1
}

say "6/7 Waiting for the API to be healthy"
if ! wait_healthy; then rollback "The API did not answer at $HEALTH_URL"; fi

say "7/7 Running the smoke checks"
if ! scripts/smoke.sh; then rollback "The smoke checks failed"; fi

echo
echo "Update finished. The new version is running and the smoke checks passed."
