#!/usr/bin/env bash
# Post-start smoke checks for the Tailscale-hosted stack. Run after
# scripts/prod-compose.sh up -d --build and scripts/tailscale-serve.sh.
# On an invite-only server, set VOIDLINK_INVITE_CODE to a valid code so the
# upload check can create its throwaway smoke_* account.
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
  echo "Missing $ENV_FILE. Run scripts/generate-secrets.mjs first." >&2
  exit 1
fi
host="$(env_value PUBLIC_HOST)"
ip="$(env_value TAILSCALE_IP)"
if [ -z "$host" ] || [ -z "$ip" ]; then
  echo "PUBLIC_HOST and TAILSCALE_IP must be set in $ENV_FILE." >&2
  exit 1
fi
base="https://${host}"

# 1. All containers running and healthy.
ps_json="$(scripts/prod-compose.sh ps -a --format json 2>/dev/null || true)"
if [ -z "$ps_json" ]; then
  fail "Compose stack is not running" "Start it with scripts/prod-compose.sh up -d --build, then check 'scripts/prod-compose.sh ps'."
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
  fail "Node 22 is needed for the container and upload checks" "Install Node.js 22 and run scripts/smoke.sh again."
fi

# 2. Health over HTTPS.
if command -v curl >/dev/null 2>&1; then
  # The first HTTPS request can take a while while Tailscale fetches the
  # certificate for the host, so allow up to 60 seconds.
  health="$(curl -fsS --max-time 60 "${base}/v1/health" 2>/dev/null || true)"
  if printf '%s' "$health" | grep -q '"status":"ok"'; then
    pass "${base}/v1/health answered ok over HTTPS"
  else
    fail "${base}/v1/health did not answer ok after 60s" "Check 'scripts/prod-compose.sh logs web api' and 'tailscale serve status'. HTTPS certificates must be enabled in Tailscale."
  fi
else
  fail "curl is not installed" "Install curl for the health and LiveKit checks."
fi

# 3. WebSocket upgrade through nginx over HTTPS.
if command -v node >/dev/null 2>&1; then
  if ws_out="$(node --input-type=module - "$base" <<'NODE' 2>&1
const base = process.argv[2];
const url = base.replace(/^http/, "ws") + "/socket.io/?EIO=4&transport=websocket";
const ws = new WebSocket(url);
const timer = setTimeout(() => { console.error("no open packet within 8s"); process.exit(1); }, 8000);
ws.onmessage = (event) => {
  const text = String(event.data);
  clearTimeout(timer);
  if (text.startsWith("0")) {
    console.log("open packet received");
    ws.close();
    process.exit(0);
  }
  console.error(`unexpected packet: ${text.slice(0, 40)}`);
  process.exit(1);
};
ws.onerror = () => { clearTimeout(timer); console.error("websocket connection failed"); process.exit(1); };
NODE
)"; then
    pass "WebSocket upgrade over HTTPS works ($ws_out)"
  else
    fail "WebSocket upgrade over HTTPS failed" "$ws_out — check the nginx /socket.io/ block and 'scripts/prod-compose.sh logs api web'."
  fi
fi

# 4. Presigned upload and download round-trip through MinIO on port 9443.
if command -v node >/dev/null 2>&1; then
  if upload_out="$(node --input-type=module - "$base" <<'NODE' 2>&1
const base = process.argv[2];
const suffix = Math.random().toString(36).slice(2, 8);
const username = `smoke_${Date.now().toString(36)}_${suffix}`;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWM4sUD9PwgzwBgAW7IKOUa+R9YAAAAASUVORK5CYII=", "base64");
const json = { "content-type": "application/json" };
const reg = await fetch(`${base}/v1/auth/register`, {
  method: "POST",
  headers: json,
  body: JSON.stringify({ username, displayName: "Smoke Test", email: `${username}@voidlink.test`, password: "Smoke-Test-Pass-123", ...(process.env.VOIDLINK_INVITE_CODE ? { inviteCode: process.env.VOIDLINK_INVITE_CODE } : {}) }),
});
if (!reg.ok) throw new Error(`register failed (${reg.status}): ${(await reg.text()).slice(0, 160)}`);
const auth = (await reg.json()).data;
const authHeaders = { ...json, Authorization: `Bearer ${auth.accessToken}` };
const presignedRes = await fetch(`${base}/v1/uploads/presign`, {
  method: "POST",
  headers: authHeaders,
  body: JSON.stringify({ kind: "IMAGE", mimeType: "image/png", sizeBytes: png.length }),
});
if (!presignedRes.ok) throw new Error(`presign failed (${presignedRes.status}): ${(await presignedRes.text()).slice(0, 160)}`);
const presigned = (await presignedRes.json()).data;
const put = await fetch(presigned.url, { method: "PUT", headers: presigned.headers, body: png });
if (!put.ok) throw new Error(`upload failed (${put.status}) to ${presigned.url.split("?")[0]} — check S3_PUBLIC_ENDPOINT, MinIO, and tailscale serve on port 9443`);
const completeRes = await fetch(`${base}/v1/uploads/${presigned.uploadId}/complete`, {
  method: "POST",
  headers: authHeaders,
  body: JSON.stringify({}),
});
if (!completeRes.ok) throw new Error(`complete failed (${completeRes.status}): ${(await completeRes.text()).slice(0, 160)}`);
const completed = (await completeRes.json()).data;
const mediaRes = await fetch(`${base}${completed.attachment.url}`);
if (!mediaRes.ok) throw new Error(`download failed (${mediaRes.status})`);
const bytes = Buffer.from(await mediaRes.arrayBuffer());
if (bytes.length === 0) throw new Error("downloaded media was empty");
console.log(`uploaded ${png.length} bytes and downloaded ${bytes.length} bytes as ${username}`);
NODE
)"; then
    pass "Presigned upload and download round-trip works ($upload_out)"
  else
    fail "Presigned upload round-trip failed" "$upload_out"
  fi
fi

# 5. LiveKit and coturn answer on the Tailscale IP.
livekit_code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "http://${ip}:7880/" 2>/dev/null || true)"
if [ -n "$livekit_code" ] && [ "$livekit_code" != "000" ]; then
  pass "LiveKit answers on the Tailscale IP (http://${ip}:7880 -> HTTP ${livekit_code})"
else
  fail "LiveKit does not answer on ${ip}:7880" "Check TAILSCALE_IP in $ENV_FILE matches 'tailscale ip -4', the livekit port bindings in docker-compose.prod.yml, and 'scripts/prod-compose.sh logs livekit'."
fi

# 5b. LiveKit signaling upgrades to WebSocket over HTTPS (tailscale serve 7443).
# Browsers on the HTTPS app block a plain ws:// LiveKit URL as mixed content.
if command -v node >/dev/null 2>&1; then
  livekit_key="$(env_value LIVEKIT_API_KEY)"
  livekit_secret="$(env_value LIVEKIT_API_SECRET)"
  livekit_url="$(env_value LIVEKIT_URL)"
  if [ -z "$livekit_key" ] || [ -z "$livekit_secret" ]; then
    fail "LiveKit keys are missing in $ENV_FILE" "Run: node scripts/generate-secrets.mjs --host ${host} --ip ${ip} --force. Warning: --force changes the database password, so the API can no longer connect to the existing database."
  elif wss_out="$(node --input-type=module - "$livekit_key" "$livekit_secret" "https://${host}:7443" <<'NODE' 2>&1
import { createHmac } from 'node:crypto';
const [apiKey, apiSecret, base] = process.argv.slice(2);
const b64 = (value) => Buffer.from(value).toString('base64url');
function token(grants, identity) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64(JSON.stringify({
    iss: apiKey,
    sub: identity,
    name: 'Smoke Test',
    nbf: now - 5,
    exp: now + 60,
    video: grants,
  }));
  const signature = createHmac('sha256', apiSecret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}
async function twirp(method, authToken, body) {
  const response = await fetch(`${base}/twirp/livekit.RoomService/${method}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`${method} failed (${response.status}): ${(await response.text()).slice(0, 200)}`);
  }
  return response.json().catch(() => ({}));
}
const room = `smoke-${Date.now().toString(36)}`;
const admin = token({ roomCreate: true, roomList: true, roomAdmin: true }, 'smoke-admin');
await twirp('CreateRoom', admin, { name: room });
try {
  const join = token({ roomJoin: true, room }, 'smoke-join');
  const url = `${base.replace(/^https/, 'wss')}/rtc?access_token=${encodeURIComponent(join)}&auto_subscribe=1`;
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => { reject(new Error('no WebSocket open within 10s')); }, 10000);
    ws.onopen = () => { clearTimeout(timer); ws.close(); resolve(); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('WebSocket upgrade failed')); };
  });
  console.log(`created room ${room} and upgraded wss://${host_display(base)}/rtc`);
} finally {
  await twirp('DeleteRoom', admin, { room }).catch(() => {});
}
function host_display(value) {
  return value.replace(/^https?:\/\//, '');
}
NODE
)"; then
    pass "LiveKit WebSocket upgrade over HTTPS works ($wss_out)"
  else
    fail "LiveKit WebSocket upgrade over HTTPS (wss://${host}:7443) failed" "$wss_out — LIVEKIT_URL expected wss://${host}:7443, found '${livekit_url:-empty}' in $ENV_FILE. Edit that one line and restart: sed -i 's|^LIVEKIT_URL=.*|LIVEKIT_URL=wss://${host}:7443|' $ENV_FILE && scripts/prod-compose.sh up -d. Do NOT re-run generate-secrets.mjs --force: --force changes the database password and the API can no longer connect to the existing database. Also check that scripts/tailscale-serve.sh mounted HTTPS 7443 to 127.0.0.1:7880, and 'scripts/prod-compose.sh logs livekit'."
  fi
fi

# 6. The API starts offline: no package downloader in the entrypoint, and the
# migration and TypeScript tools are already installed in the image.
if command -v node >/dev/null 2>&1; then
  if offline_out="$(scripts/prod-compose.sh exec -T api sh -c '
    set -e
    entry=/usr/local/bin/voidlink-api-entrypoint
    if grep -nE "(^|[[:space:]])(npx|npm (exec|install|i)|pnpm|yarn)([[:space:]]|$)" "$entry"; then
      echo "entrypoint calls a package downloader"; exit 1
    fi
    test -x ./node_modules/.bin/prisma || { echo "prisma CLI is not installed"; exit 1; }
    test -f ./node_modules/tsx/package.json || { echo "tsx is not installed"; exit 1; }
    echo "entrypoint uses installed binaries only"
  ' 2>&1)"; then
    pass "API starts without package downloads ($offline_out)"
  else
    fail "API start may download packages or lack its tools" "$offline_out — rebuild the image after checking docker/server-entrypoint.sh and apps/server/package.json."
  fi
fi

if timeout 5 bash -c "exec 3<>/dev/tcp/${ip}/3478" 2>/dev/null; then
  pass "coturn accepts TCP connections on the Tailscale IP (${ip}:3478)"
else
  fail "coturn does not accept TCP connections on ${ip}:3478" "Check TAILSCALE_IP, the coturn port bindings in docker-compose.prod.yml, and 'scripts/prod-compose.sh logs coturn'."
fi

echo
if [ "$failures" -gt 0 ]; then
  echo "smoke: $failures check(s) failed."
  exit 1
fi
echo "smoke: all checks passed."
