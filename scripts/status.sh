#!/usr/bin/env bash
# Prints the health of the hosted stack on one screen: containers, Tailscale
# serve and funnel, free disk space and the date of the newest backup.
set -uo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="${ENV_FILE:-.env.production}"

echo "VoidLink status - $(date -u '+%Y-%m-%d %H:%M UTC')"
echo

echo "== Containers =="
scripts/prod-compose.sh ps -a 2>&1 || echo "Could not read the compose stack (is Docker running and $ENV_FILE present?)"
echo

if command -v tailscale >/dev/null 2>&1; then
  serve="$(tailscale serve status 2>&1 || true)"
  funnel="$(tailscale funnel status 2>&1 || true)"

  echo "== Tailscale serve (443, 9443, 7443 must be tailnet only) =="
  printf '%s\n' "$serve"
  echo

  echo "== Tailscale funnel (must be off) =="
  printf '%s\n' "$funnel"
  if printf '%s\n' "$funnel" | grep -qiE 'funnel (is )?on'; then
    echo "WARNING: Funnel is on. Turn it off with: tailscale funnel reset"
  fi
  if printf '%s\n' "$serve" | grep -qiE 'funnel on'; then
    echo "WARNING: a serve mount shows Funnel on. Turn it off with: tailscale funnel reset"
  fi
  for port in 9443 7443; do
    if ! printf '%s\n' "$serve" | grep -qF ":${port}"; then
      echo "WARNING: HTTPS port ${port} is not served. Run: scripts/tailscale-serve.sh"
    fi
  done
else
  echo "== Tailscale =="
  echo "tailscale CLI is not installed on this machine."
fi
echo

echo "== Disk =="
df -h . 2>/dev/null | awk 'NR==1 || NR==2'
echo

echo "== Last backup =="
latest="$(ls -1t backups/voidlink-db-*.dump 2>/dev/null | head -n 1 || true)"
if [ -n "$latest" ]; then
  echo "$latest"
  echo "  written $(date -u -r "$latest" '+%Y-%m-%d %H:%M UTC'), $(du -h "$latest" | cut -f1)"
  count="$(ls -1 backups/voidlink-db-*.dump 2>/dev/null | wc -l | tr -d ' ')"
  echo "  $count database backup(s) kept in backups/"
else
  echo "No database backup found in backups/. Run: scripts/backup.sh"
fi
