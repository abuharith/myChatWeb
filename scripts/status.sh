#!/usr/bin/env bash
# Prints the health of the hosted stack on one screen: containers, Tailscale
# serve and funnel, free disk space and the date of the newest backup.
# Warns when the newest backup is older than 2 days or the disk is 85% full.
set -uo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="${ENV_FILE:-.env.production}"
offsite="${OFFSITE_BACKUP_DIR:-}"
if [ -z "$offsite" ] && [ -r /etc/voidlink/backup.env ]; then
  offsite="$(sed -n 's/^OFFSITE_BACKUP_DIR=//p' /etc/voidlink/backup.env 2>/dev/null | head -n 1 || true)"
fi

file_mtime() {
  stat -c '%Y' "$1" 2>/dev/null || stat -f '%m' "$1" 2>/dev/null || echo 0
}

age_hours() {
  local seconds="$1"
  echo $((seconds / 3600))
}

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
used_pct="$(df -Pk . 2>/dev/null | awk 'NR==2 {gsub("%", "", $5); print $5}')"
if [ -n "$used_pct" ] && [ "$used_pct" -ge 85 ] 2>/dev/null; then
  echo "WARNING: the disk is ${used_pct}% full (warn at 85%). Free space or remove old files."
fi
echo

backup_warning() {
  local latest="$1" where="$2" age seconds days hours
  seconds=$(( $(date +%s) - $(file_mtime "$latest") ))
  [ "$seconds" -lt 0 ] && seconds=0
  hours="$(age_hours "$seconds")"
  if [ "$seconds" -gt 172800 ]; then
    days=$((seconds / 86400))
    if [ "$days" -ge 2 ]; then
      echo "WARNING: the newest ${where} backup is ${days} days old (more than 2 days). Run: scripts/backup.sh"
    else
      echo "WARNING: the newest ${where} backup is ${hours} hours old (more than 2 days). Run: scripts/backup.sh"
    fi
  fi
}

echo "== Last backup =="
latest="$(ls -1t backups/voidlink-db-*.dump 2>/dev/null | head -n 1 || true)"
if [ -n "$latest" ]; then
  echo "$latest"
  echo "  written $(date -u -r "$latest" '+%Y-%m-%d %H:%M UTC' 2>/dev/null || date -u '+%Y-%m-%d %H:%M UTC'), $(du -h "$latest" | cut -f1)"
  count="$(ls -1 backups/voidlink-db-*.dump 2>/dev/null | wc -l | tr -d ' ')"
  echo "  $count database backup(s) kept in backups/"
  backup_warning "$latest" "local"
else
  echo "No database backup found in backups/."
  echo "WARNING: there is no database backup yet. Run: scripts/backup.sh"
fi

if [ -n "$offsite" ]; then
  echo
  echo "== Off-machine backup folder ($offsite) =="
  latest_off="$(ls -1t "$offsite"/voidlink-db-*.dump 2>/dev/null | head -n 1 || true)"
  if [ -n "$latest_off" ]; then
    echo "$latest_off"
    echo "  written $(date -u -r "$latest_off" '+%Y-%m-%d %H:%M UTC' 2>/dev/null || date -u '+%Y-%m-%d %H:%M UTC'), $(du -h "$latest_off" | cut -f1)"
    backup_warning "$latest_off" "off-machine"
  else
    echo "WARNING: no off-machine backup found in $offsite. Run: scripts/backup.sh"
  fi
fi
