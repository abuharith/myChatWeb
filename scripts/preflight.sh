#!/usr/bin/env bash
# Checks this machine before the first production start. Each check prints
# PASS or FAIL with the exact fix. Exit code 0 only when every check passes.
set -uo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="${ENV_FILE:-.env.production}"
failures=0
warnings=0

pass() { printf 'PASS  %s\n' "$1"; }
fail() {
  printf 'FAIL  %s\n      Fix: %s\n' "$1" "$2"
  failures=$((failures + 1))
}
warn() {
  printf 'WARN  %s\n' "$1"
  if [ -n "${2:-}" ]; then printf '      %s\n' "$2"; fi
  warnings=$((warnings + 1))
}

env_value() {
  sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | head -n 1
}

# --force rewrites every secret, including the database password. On an existing
# install that leaves the API unable to connect to the current database.
FORCE_WARNING="Do NOT re-run generate-secrets.mjs --force on an existing install: --force changes the database password and the API can no longer connect to the existing database."

# --- Docker and Compose -----------------------------------------------------
if command -v docker >/dev/null 2>&1; then
  pass "Docker installed ($(docker --version 2>/dev/null | head -n 1))"
  if docker info >/dev/null 2>&1; then
    pass "Docker daemon reachable"
  else
    fail "Docker daemon is not reachable" "Start Docker and allow this user to run 'docker info' (add the user to the docker group, then sign in again)."
  fi
  if docker compose version >/dev/null 2>&1; then
    pass "Docker Compose plugin present ($(docker compose version --short 2>/dev/null | head -n 1))"
  else
    fail "Docker Compose plugin missing" "Install the Docker Compose v2 plugin (package docker-compose-plugin)."
  fi
else
  fail "Docker is not installed" "Install Docker Engine and the Compose plugin: https://docs.docker.com/engine/install/"
fi

# --- Tailscale --------------------------------------------------------------
tailscale_ip=""
if command -v tailscale >/dev/null 2>&1; then
  pass "Tailscale CLI installed"
  status_json="$(tailscale status --json 2>/dev/null || true)"
  if printf '%s' "$status_json" | grep -qE '"BackendState":[[:space:]]*"Running"'; then
    pass "Tailscale is logged in and running"
  else
    fail "Tailscale is not logged in" "Run 'sudo tailscale up' and sign in to your tailnet."
  fi
  if printf '%s' "$status_json" | grep -qE '"MagicDNSSuffix":[[:space:]]*"[^"]+"'; then
    pass "MagicDNS is enabled"
  else
    fail "MagicDNS is not enabled" "In the Tailscale admin console open DNS -> MagicDNS and turn it on."
  fi
  if printf '%s' "$status_json" | grep -qE '"CertDomains":[[:space:]]*\['; then
    pass "HTTPS certificates are enabled for the tailnet"
  else
    fail "HTTPS certificates are not enabled" "In the Tailscale admin console open DNS -> HTTPS Certificates and turn it on; then run 'tailscale cert <host>' once."
  fi
  tailscale_ip="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"
else
  fail "Tailscale is not installed" "Install Tailscale with 'curl -fsSL https://tailscale.com/install.sh | sh', then run 'sudo tailscale up'."
fi

# --- .env.production and generated configs ----------------------------------
if [ -f "$ENV_FILE" ]; then
  pass "$ENV_FILE present"
  mode="$(stat -c '%a' "$ENV_FILE" 2>/dev/null || stat -f '%Lp' "$ENV_FILE" 2>/dev/null || true)"
  if [ "$mode" = "600" ] || [ "$mode" = "400" ]; then
    pass "$ENV_FILE permissions are private ($mode)"
  else
    fail "$ENV_FILE permissions are ${mode:-unknown}, expected 600" "Run: chmod 600 $ENV_FILE"
  fi
  if [ "$(env_value NODE_ENV)" = "production" ]; then
    pass "NODE_ENV is production"
  else
    fail "NODE_ENV is not production in $ENV_FILE" "Set NODE_ENV=production in $ENV_FILE, then run scripts/prod-compose.sh up -d. Regenerating with 'node scripts/generate-secrets.mjs --host <host> --ip ${tailscale_ip:-<tailscale-ip>} --force' also resets it. $FORCE_WARNING"
  fi

  required_keys=(
    POSTGRES_PASSWORD REDIS_PASSWORD JWT_ACCESS_SECRET JWT_REFRESH_SECRET
    MEDIA_SIGNING_SECRET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY S3_PUBLIC_ENDPOINT
    MINIO_ROOT_USER MINIO_ROOT_PASSWORD VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY
    TURN_SECRET LIVEKIT_URL LIVEKIT_API_KEY LIVEKIT_API_SECRET TAILSCALE_IP
    PUBLIC_HOST WEB_ORIGIN
  )
  missing=()
  empty=()
  for key in "${required_keys[@]}"; do
    if ! grep -q "^${key}=" "$ENV_FILE"; then
      missing+=("$key")
    elif [ -z "$(env_value "$key")" ]; then
      empty+=("$key")
    fi
  done
  if [ ${#missing[@]} -eq 0 ] && [ ${#empty[@]} -eq 0 ]; then
    pass "All required values are set in $ENV_FILE"
  else
    fail "Values missing or empty in $ENV_FILE: ${missing[*]:-} ${empty[*]:-}" "Fill in the missing lines in $ENV_FILE, then run scripts/prod-compose.sh up -d. Regenerating with 'node scripts/generate-secrets.mjs --host <host> --ip ${tailscale_ip:-<tailscale-ip>} --force' also fills them. $FORCE_WARNING"
  fi

  public_host="$(env_value PUBLIC_HOST)"
  if [ -n "$public_host" ]; then
    expected_livekit_url="wss://${public_host}:7443"
    livekit_url="$(env_value LIVEKIT_URL)"
    if [ "$livekit_url" = "$expected_livekit_url" ]; then
      pass "LIVEKIT_URL uses the HTTPS WebSocket proxy ($livekit_url)"
    else
      fail "LIVEKIT_URL is '${livekit_url:-empty}', expected $expected_livekit_url" "Re-edit that one line, then start the stack again: sed -i 's|^LIVEKIT_URL=.*|LIVEKIT_URL=$expected_livekit_url|' $ENV_FILE && scripts/prod-compose.sh up -d. Group calls need wss:// through tailscale serve on 7443 (an older .env.production may still say :7880, which browsers block on an HTTPS page). $FORCE_WARNING"
    fi
  fi

  dev_hits="$(grep -nE 'devkey|devsecret|dev-turn-secret|voidlink-dev|dev-only-access-secret|dev-only-refresh-secret' "$ENV_FILE" || true)"
  if [ -z "$dev_hits" ]; then
    pass "$ENV_FILE has no development defaults"
  else
    fail "$ENV_FILE contains development defaults" "Generate real secrets with: node scripts/generate-secrets.mjs --host <host> --ip ${tailscale_ip:-<tailscale-ip>} --force. $FORCE_WARNING"
  fi

  env_ip="$(env_value TAILSCALE_IP)"
  if [ -n "$tailscale_ip" ] && [ -n "$env_ip" ]; then
    if [ "$env_ip" = "$tailscale_ip" ]; then
      pass "TAILSCALE_IP matches this machine ($env_ip)"
    else
      fail "TAILSCALE_IP ($env_ip) does not match 'tailscale ip -4' ($tailscale_ip)" "Edit that line, then start the stack again: sed -i 's|^TAILSCALE_IP=.*|TAILSCALE_IP=$tailscale_ip|' $ENV_FILE && scripts/prod-compose.sh up -d. (Rerunning node scripts/generate-secrets.mjs --host $(env_value PUBLIC_HOST) --ip $tailscale_ip --force also fixes it. $FORCE_WARNING)"
    fi
  elif [ -z "$env_ip" ]; then
    fail "TAILSCALE_IP is missing in $ENV_FILE" "Add TAILSCALE_IP=${tailscale_ip:-<tailscale-ip>} to $ENV_FILE, then run scripts/prod-compose.sh up -d. $FORCE_WARNING"
  fi

  for cfg in docker/coturn.prod.conf docker/livekit.prod.yaml; do
    if [ ! -f "$cfg" ]; then
      fail "$cfg is missing" "Run: node scripts/generate-secrets.mjs --host <host> --ip ${tailscale_ip:-<tailscale-ip>}"
    elif grep -qE 'devkey|devsecret|dev-turn-secret|dev-only-' "$cfg"; then
      fail "$cfg contains a development value" "Run: node scripts/generate-secrets.mjs --host <host> --ip ${tailscale_ip:-<tailscale-ip>} --force. $FORCE_WARNING"
    else
      pass "$cfg present without development defaults"
    fi
  done
else
  fail "$ENV_FILE is missing" "Run: node scripts/generate-secrets.mjs --host <your-host>.<tailnet>.ts.net --ip <tailscale-ip>"
fi

# --- Ports ------------------------------------------------------------------
port_in_use() {
  local proto="$1" port="$2"
  if command -v ss >/dev/null 2>&1; then
    local listing
    if [ "$proto" = "tcp" ]; then listing="$(ss -H -ltn 2>/dev/null)"; else listing="$(ss -H -lun 2>/dev/null)"; fi
    printf '%s\n' "$listing" | awk '{print $4}' | grep -Eq "[:.]${port}\$"
  elif command -v lsof >/dev/null 2>&1; then
    if [ "$proto" = "tcp" ]; then
      lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1
    else
      lsof -nP -iUDP:"$port" >/dev/null 2>&1
    fi
  else
    return 2
  fi
}

busy=()
port_tool_missing=0
for spec in tcp:8080 tcp:9000 tcp:3478 udp:3478 tcp:5349 udp:5349 tcp:7880 tcp:7881; do
  proto="${spec%%:*}"
  port="${spec##*:}"
  port_in_use "$proto" "$port"
  rc=$?
  if [ "$rc" -eq 0 ]; then busy+=("$spec"); elif [ "$rc" -eq 2 ]; then port_tool_missing=1; fi
done
if [ "$port_tool_missing" -eq 1 ]; then
  fail "Cannot check ports (ss or lsof missing)" "Install iproute2 (ss) or lsof and rerun."
elif [ ${#busy[@]} -eq 0 ]; then
  pass "Required ports are free (8080, 9000, 3478, 5349, 7880, 7881)"
else
  fail "Ports already in use: ${busy[*]}" "Stop the process using each port (ss -ltnup | grep -E '8080|9000|3478|5349|7880|7881'), or stop an old stack with scripts/prod-compose.sh down."
fi

# --- Host firewall -----------------------------------------------------------
# Only a warning: a firewall can also be managed elsewhere. The call ports must
# be open on the tailnet interface (tailscale0) or calls and media fail.
ufw_allows() {
  local proto="$1" port="$2" listing="$3"
  printf '%s\n' "$listing" | awk -v p="$port" -v proto="$proto" '
    /ALLOW/ && /tailscale0/ {
      spec = $1
      ruleproto = "any"
      if (spec ~ "/") { split(spec, parts, "/"); spec = parts[1]; ruleproto = parts[2] }
      if (ruleproto != "any" && ruleproto != proto) next
      if (spec ~ /:/) { split(spec, r, ":"); lo = r[1]; hi = r[2] } else { lo = spec; hi = spec }
      if ((lo + 0) <= (p + 0) && (p + 0) <= (hi + 0)) found = 1
    }
    END { exit found ? 0 : 1 }'
}

print_ufw_fixes() {
  echo "      sudo ufw allow in on tailscale0 to any port 3478 proto tcp"
  echo "      sudo ufw allow in on tailscale0 to any port 3478 proto udp"
  echo "      sudo ufw allow in on tailscale0 to any port 5349 proto tcp"
  echo "      sudo ufw allow in on tailscale0 to any port 5349 proto udp"
  echo "      sudo ufw allow in on tailscale0 to any port 7880:7881 proto tcp"
  echo "      sudo ufw allow in on tailscale0 to any port 49160:49200 proto udp"
  echo "      sudo ufw allow in on tailscale0 to any port 50000:50100 proto udp"
}

call_ports=(
  tcp:3478 udp:3478 tcp:5349 udp:5349
  tcp:7880 tcp:7881 udp:49160 udp:49200 udp:50000 udp:50100
)

firewall_checked=0
if command -v ufw >/dev/null 2>&1; then
  ufw_listing="$(ufw status 2>/dev/null || true)"
  ufw_active=0
  if printf '%s\n' "$ufw_listing" | grep -qi '^Status: active'; then
    ufw_active=1
  elif ! printf '%s\n' "$ufw_listing" | grep -qi '^Status:' \
    && [ "$(systemctl is-active ufw 2>/dev/null || true)" = "active" ]; then
    ufw_active=1
  fi
  if [ "$ufw_active" -eq 1 ]; then
    firewall_checked=1
    if ! printf '%s\n' "$ufw_listing" | grep -qi '^Status: active'; then
      warn "ufw is active but its rules need root to read; check that the call ports are allowed on tailscale0" "Allow them with:"
      print_ufw_fixes
    else
      missing_ports=()
      for spec in "${call_ports[@]}"; do
        proto="${spec%%:*}"
        port="${spec##*:}"
        ufw_allows "$proto" "$port" "$ufw_listing" || missing_ports+=("$spec")
      done
      if [ ${#missing_ports[@]} -eq 0 ]; then
        pass "ufw allows the call ports on tailscale0"
      else
        warn "ufw is active and does not allow call traffic on tailscale0 (missing: ${missing_ports[*]})" "Allow it with:"
        print_ufw_fixes
      fi
    fi
  fi
fi

if command -v firewall-cmd >/dev/null 2>&1 \
  && [ "$(firewall-cmd --state 2>/dev/null || true)" = "running" ]; then
  firewall_checked=1
  trusted_zone="$(firewall-cmd --zone=trusted --list-all 2>/dev/null || true)"
  if printf '%s\n' "$trusted_zone" | grep -qE '(^|[[:space:]])tailscale0([[:space:]]|$)' \
    || firewall-cmd --zone=trusted --query-interface=tailscale0 >/dev/null 2>&1; then
    pass "firewalld trusts the tailscale0 interface"
  else
    warn "firewalld is active and the trusted zone does not include tailscale0; calls may be blocked" "Trust the tailnet interface with:"
    echo "      sudo firewall-cmd --zone=trusted --add-interface=tailscale0 --permanent"
    echo "      sudo firewall-cmd --reload"
    echo "      # or open the ports themselves: 3478/tcp+udp, 5349/tcp+udp, 7880-7881/tcp, 49160-49200/udp, 50000-50100/udp"
  fi
fi

if [ "$firewall_checked" -eq 0 ]; then
  pass "No active ufw or firewalld (call ports are not blocked on this host)"
fi

# --- Disk space -------------------------------------------------------------
avail_kb="$(df -Pk . 2>/dev/null | awk 'NR==2 {print $4}')"
if [ -n "$avail_kb" ] && [ "$avail_kb" -ge $((5 * 1024 * 1024)) ]; then
  pass "Disk space: $((avail_kb / 1024 / 1024)) GB free (at least 5 GB)"
else
  fail "Not enough free disk space (${avail_kb:-0} KB free, need 5 GB)" "Free at least 5 GB on the disk that holds the Docker data directory (see 'docker info | grep \"Docker Root Dir\"')."
fi

echo
if [ "$failures" -gt 0 ]; then
  echo "preflight: $failures check(s) failed. Fix them and run scripts/preflight.sh again."
  exit 1
fi
if [ "$warnings" -gt 0 ]; then
  echo "preflight: all checks passed, with $warnings warning(s) to review."
else
  echo "preflight: all checks passed."
fi
