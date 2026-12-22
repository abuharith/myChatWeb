#!/usr/bin/env bash
# Publishes the stack over HTTPS inside the tailnet only, using Tailscale serve.
# Funnel is never enabled: only devices signed in to your tailnet can reach it.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v tailscale >/dev/null 2>&1; then
  echo "tailscale CLI is not installed. Install Tailscale and run 'tailscale up' first." >&2
  exit 1
fi

env_file="${ENV_FILE:-.env.production}"
if [ ! -f "$env_file" ]; then
  echo "Missing $env_file. Run scripts/generate-secrets.mjs first." >&2
  exit 1
fi
host="$(sed -n 's/^PUBLIC_HOST=//p' "$env_file" | head -n 1)"
if [ -z "$host" ]; then
  echo "PUBLIC_HOST is missing in $env_file." >&2
  exit 1
fi

# Coturn and LiveKit publish only on TAILSCALE_IP, so it must be this machine.
expected_ip="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"
env_ip="$(sed -n 's/^TAILSCALE_IP=//p' "$env_file" | head -n 1)"
if [ -z "$env_ip" ]; then
  echo "TAILSCALE_IP is missing in $env_file. Rerun scripts/generate-secrets.mjs with --ip ${expected_ip:-<tailscale-ip>}." >&2
  exit 1
fi
if [ -n "$expected_ip" ] && [ "$env_ip" != "$expected_ip" ]; then
  echo "TAILSCALE_IP in $env_file ($env_ip) does not match this machine ($expected_ip)." >&2
  exit 1
fi

# Funnel exposes services to the public internet. Refuse to continue if it is
# on for any port (443 app, 9443 uploads, 7443 LiveKit signaling).
funnel="$(tailscale funnel status 2>&1 || true)"
serve_before="$(tailscale serve status 2>&1 || true)"
if printf '%s\n' "$funnel" | grep -qiE 'funnel (is )?on' \
  || printf '%s\n' "$serve_before" | grep -qiE 'funnel on'; then
  echo "Funnel is enabled on this machine. Disable it with 'tailscale funnel reset'." >&2
  printf '%s\n' "$funnel" >&2
  printf '%s\n' "$serve_before" >&2
  exit 1
fi

# HTTPS 443: web app + API through nginx. HTTPS 9443: MinIO for presigned uploads.
# HTTPS 7443: LiveKit signaling for group calls (WebSocket; browsers on the
# HTTPS app block plain ws://). RTC media stays on the Tailscale IP.
tailscale serve --bg --https=443 http://127.0.0.1:8080
tailscale serve --bg --https=9443 http://127.0.0.1:9000
tailscale serve --bg --https=7443 http://127.0.0.1:7880

serve_after="$(tailscale serve status 2>&1 || true)"
for port in 443 9443 7443; do
  if [ "$port" = "443" ]; then
    pattern="https://${host} "
  else
    pattern="https://${host}:${port}"
  fi
  if ! printf '%s\n' "$serve_after" | grep -qF "$pattern"; then
    echo "tailscale serve did not list $pattern in 'tailscale serve status'." >&2
    printf '%s\n' "$serve_after" >&2
    exit 1
  fi
done
if printf '%s\n' "$serve_after" | grep -qiE 'funnel on'; then
  echo "Tailscale show Funnel on a serve mount. Run 'tailscale funnel reset' and rerun this script." >&2
  exit 1
fi

echo
echo "Tailnet URLs:"
echo "  App:  https://${host}"
echo "  Media uploads: https://${host}:9443"
echo "  Group-call signaling: wss://${host}:7443"
echo
echo "Serve status (443, 9443 and 7443 must all be tailnet only):"
tailscale serve status
echo
echo "Funnel status (must show Funnel is not enabled):"
tailscale funnel status || true
echo
if command -v curl >/dev/null 2>&1; then
  if curl -fsS --max-time 10 "https://${host}/v1/health" >/dev/null; then
    echo "Health check over HTTPS passed."
  else
    echo "Health check over HTTPS failed. Check that DNS resolves to this machine and the stack is up." >&2
    exit 1
  fi
fi
