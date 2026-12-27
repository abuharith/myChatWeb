#!/usr/bin/env bash
# Thin wrapper around the production compose file. Always passes the generated
# env file so interpolation and container environment agree.
set -euo pipefail
cd "$(dirname "$0")/.."

env_file="${ENV_FILE:-.env.production}"
if [ ! -f "$env_file" ]; then
  echo "Missing $env_file. Run: node scripts/generate-secrets.mjs --host <tailnet-host>" >&2
  exit 1
fi

# The API container mounts this folder read-only for the backup-age health card.
# Create it here so Docker never makes it root-owned on a fresh install.
mkdir -p backups

exec docker compose --env-file "$env_file" -f docker-compose.prod.yml "$@"
