#!/usr/bin/env bash
# Checks that the stack came back by itself after a reboot: all containers are
# running and healthy, their restart policy is unless-stopped, HTTPS health
# answers, Tailscale Serve lists 443, 9443 and 7443, and Funnel is off.
# Prints PASS or FAIL for each check and exits 1 if any check fails.
set -uo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="${ENV_FILE:-.env.production}"
failures=0

pass() { printf 'PASS  %s\n' "$1"; }
fail() {
  printf 'FAIL  %s\n' "$1"
  if [ -n "${2:-}" ]; then printf '      %s\n' "$2"; fi
  failures=$((failures + 1))
}

env_value() { sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | head -n 1; }

if [ ! -f "$ENV_FILE" ]; then
  echo "FAIL  $ENV_FILE is missing" >&2
  exit 1
fi
host="$(env_value PUBLIC_HOST)"
if [ -z "$host" ]; then
  echo "FAIL  PUBLIC_HOST is missing in $ENV_FILE" >&2
  exit 1
fi

# 1. Every container is running and healthy.
ps_json="$(scripts/prod-compose.sh ps -a --format json 2>/dev/null || true)"
if [ -z "$ps_json" ]; then
  fail "Compose stack is not running" "Run scripts/boot.sh or scripts/prod-compose.sh up -d, then check scripts/prod-compose.sh ps."
elif command -v node >/dev/null 2>&1; then
  if problems="$(printf '%s' "$ps_json" | node -e '
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  const text = raw.trim();
  let rows = [];
  try {
    const parsed = JSON.parse(text);
    rows = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    rows = text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  }
  const expected = ["postgres", "redis", "minio", "api", "web", "coturn", "livekit"];
  const problems = [];
  for (const name of expected) {
    const row = rows.find((r) => String(r.Service ?? "") === name)
      ?? rows.find((r) => String(r.Name ?? "").includes(name));
    if (!row) { problems.push(`${name} not found`); continue; }
    const state = String(row.State ?? "").toLowerCase();
    const health = String(row.Health ?? "").toLowerCase();
    if (state !== "running") problems.push(`${name} state=${state || "unknown"}`);
    else if (health && health !== "healthy") problems.push(`${name} health=${health}`);
  }
  if (problems.length) { console.log(problems.join("; ")); process.exit(1); }
  console.log("all running");
});
' 2>&1)"; then
    pass "All 7 containers are running and healthy"
  else
    fail "Container health check failed" "$problems — inspect with scripts/prod-compose.sh ps and scripts/prod-compose.sh logs <service>."
  fi
else
  fail "Node 22 is needed for the container check" "Install Node.js 22 and run scripts/verify-boot.sh again."
fi

# 2. Every container restarts unless it was stopped on purpose.
ids="$(scripts/prod-compose.sh ps -q 2>/dev/null || true)"
if [ -n "$ids" ]; then
  policies="$(docker inspect --format '{{.Name}} {{.HostConfig.RestartPolicy.Name}}' $ids 2>/dev/null || true)"
  total="$(printf '%s\n' "$policies" | grep -c . || true)"
  good="$(printf '%s\n' "$policies" | grep -c ' unless-stopped$' || true)"
  if [ "$total" -ge 7 ] && [ "$good" -eq "$total" ]; then
    pass "All $total containers restart unless-stopped"
  else
    fail "Some containers do not have restart: unless-stopped" "$policies — check docker-compose.prod.yml and recreate the stack with scripts/prod-compose.sh up -d."
  fi
else
  fail "Could not read container restart policies" "No containers found. Start the stack with scripts/boot.sh."
fi

# 3. The app answers over HTTPS.
if command -v curl >/dev/null 2>&1; then
  health="$(curl -fsS --max-time 60 "https://${host}/v1/health" 2>/dev/null || true)"
  if printf '%s' "$health" | grep -q '"status":"ok"'; then
    pass "https://${host}/v1/health answered ok"
  else
    fail "https://${host}/v1/health did not answer ok" "Check 'scripts/prod-compose.sh logs api web', DNS and 'tailscale serve status'. If the mounts are missing, run scripts/tailscale-serve.sh."
  fi
else
  fail "curl is not installed" "Install curl for the health check."
fi

# 4. Tailscale Serve lists the three HTTPS ports and Funnel is off.
if command -v tailscale >/dev/null 2>&1; then
  serve="$(tailscale serve status 2>&1 || true)"
  funnel="$(tailscale funnel status 2>&1 || true)"
  missing=()
  for port in 443 9443 7443; do
    if [ "$port" = "443" ]; then pattern="https://${host} "; else pattern="https://${host}:${port}"; fi
    if ! printf '%s\n' "$serve" | grep -qF "$pattern"; then missing+=("$port"); fi
  done
  if [ ${#missing[@]} -eq 0 ]; then
    pass "Tailscale Serve lists 443, 9443 and 7443"
  else
    fail "Tailscale Serve is missing port(s): ${missing[*]}" "Run: scripts/tailscale-serve.sh"
  fi
  if printf '%s\n' "$funnel" | grep -qiE 'funnel (is )?on' \
    || printf '%s\n' "$serve" | grep -qiE 'funnel on'; then
    fail "Tailscale Funnel is on" "Turn it off with: tailscale funnel reset"
  else
    pass "Tailscale Funnel is off"
  fi
else
  fail "tailscale CLI is not installed" "Install Tailscale and run 'sudo tailscale up', then run scripts/tailscale-serve.sh."
fi

echo
if [ "$failures" -gt 0 ]; then
  echo "verify-boot: $failures check(s) failed."
  exit 1
fi
echo "verify-boot: all checks passed."
