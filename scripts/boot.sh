#!/usr/bin/env bash
# Starts the stack after a reboot and puts the Tailscale Serve HTTPS mounts back.
# Used by ops/voidlink-boot.service; can also be run by hand.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "Starting VoidLink containers..."
scripts/prod-compose.sh up -d

echo "Waiting for the API to answer on 127.0.0.1:8080..."
deadline=$(( $(date +%s) + ${BOOT_HEALTH_TIMEOUT:-180} ))
until curl -fsS --max-time 5 "http://127.0.0.1:8080/v1/health" >/dev/null 2>&1; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "The API did not answer in time. Check: scripts/prod-compose.sh logs api" >&2
    exit 1
  fi
  sleep 2
done

echo "Restoring Tailscale Serve HTTPS mounts..."
scripts/tailscale-serve.sh

echo "VoidLink is up. Run scripts/verify-boot.sh to check everything."
