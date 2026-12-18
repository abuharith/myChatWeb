# Deployment (Tailscale HTTPS)

VoidLink runs as a small Docker Compose stack on one machine and is published to
your tailnet over HTTPS with `tailscale serve`. Funnel is **not** used, so only
devices signed in to your tailnet can reach it. Shared links to people outside
the tailnet do not work.

The stack has: nginx (`web`), the API (`api`), PostgreSQL, Redis, MinIO, coturn
and LiveKit.

## 1. Prerequisites

- A Linux or macOS host with Docker Engine and the Compose plugin.
- Tailscale installed and signed in on the host: `sudo tailscale up`.
- Node.js 22 on the host (for the secret script and the device test).
- The tailnet hostname and tailnet IP of the host:
  `tailscale ip -4` for the IP, and the machine name in the Tailscale admin
  console or `tailscale status` for `https://<host>.<tailnet>.ts.net`.

## 2. Generate secrets

```bash
node scripts/generate-secrets.mjs --host your-host.tailnet.ts.net --ip 100.x.y.z
```

This writes three private files (mode 0600, gitignored):

- `.env.production` — passwords, JWT secrets, media signing secret, VAPID keys
  and service URLs.
- `docker/coturn.prod.conf` — TURN shared secret and realm.
- `docker/livekit.prod.yaml` — LiveKit keys and advertised node IP.

It refuses to overwrite existing files unless you pass `--force`. Keep these
files out of Git and backups you share. VAPID keys are generated here, so push
needs no extra step.

## 3. Start the stack

```bash
scripts/prod-compose.sh up -d --build
```

The API container runs `prisma migrate deploy` before it starts listening. The
first build takes a few minutes. Check the API through nginx:

```bash
curl http://127.0.0.1:8080/v1/health
```

Only nginx (`127.0.0.1:8080`) and MinIO (`127.0.0.1:9000`) bind to localhost.
The other services are reachable only on the compose network or their call ports.

## 4. HTTPS with Tailscale serve (no Funnel)

```bash
scripts/tailscale-serve.sh
```

The script:

- refuses to run if Funnel is already on,
- serves `https://<host>` (port 443) from nginx on `127.0.0.1:8080`,
- serves `https://<host>:9443` from MinIO on `127.0.0.1:9000` for browser
  uploads (presigned `PUT` URLs point here),
- prints `tailscale serve status` and `tailscale funnel status`, and checks
  `/v1/health` over HTTPS.

`tailscale serve` only exposes the service to your tailnet. Do not run
`tailscale funnel`. To confirm, `tailscale funnel status` must show that Funnel
is not enabled. Test from a phone or another machine on the tailnet; a device
off the tailnet must not reach the URL.

## 5. First admin

The demo seed refuses production, so register the first account in the app,
then promote it:

```bash
scripts/prod-compose.sh exec api npm run admin:first -w @voidlink/server -- <username-or-email>
```

Sign in again afterwards. The command clears that account's sessions so the new
role reaches the next access token.

## 6. Backup and restore

Backup (database dump plus media volume archive) into `backups/`:

```bash
scripts/backup.sh
```

Use `--no-media` to skip the media archive. Files are mode 0600. Example cron
entry for a nightly backup at 03:15:

```cron
15 3 * * * cd /opt/voidlink && scripts/backup.sh >> backups/backup.log 2>&1
```

Restore a dump (and optionally a media archive). This overwrites the live
database, stops the API during the restore, and asks for confirmation unless
`--yes` is passed:

```bash
scripts/restore.sh backups/voidlink-db-<stamp>.dump backups/voidlink-media-<stamp>.tar.gz
```

Run a test restore before you depend on a backup.

## 7. Real-device test

From a second device on the tailnet (Node 22, no `npm install` needed):

```bash
node scripts/real-device-test.mjs https://your-host.tailnet.ts.net
```

The script registers two throwaway accounts (`rd_<time>_a/b`), checks health,
web delivery, REST send/read, live Socket.IO delivery and media presign over
HTTPS. It prints a manual checklist for calls, uploads and push. Remove the test
accounts with the Admin screen when you are done.

## 8. Push notification checklist (prove it over HTTPS)

Push delivery through FCM was accepted once, but no notification appeared in
Chrome. Treat push as **unproven** until this list passes on two devices.

Setup is already done by the secret script (`VAPID_*` keys in `.env.production`);
open the HTTPS origin in Chrome and allow notifications when asked.

- [ ] Settings → Notifications shows the switch on and the browser reports a
      subscription.
- [ ] "Send test" shows "sent: 1" in the API log **and** a notification appears
      in the OS notification centre (not only in Chrome's own list).
- [ ] Chrome DevTools → Application → Service Workers shows the worker active
      and not in "waiting".
- [ ] DevTools → Application → Push Messaging → "Test push" reaches the worker
      and logs the payload.
- [ ] With the tab closed, a second account sends a message. The notification
      shows the sender and preview text, and the OS plays sound if allowed.
- [ ] Click the notification. The app opens at `/?conversation=<id>`, shows that
      thread, and drops the query from the address bar.
- [ ] A mention of the account pushes even with the tab open.
- [ ] A missed call pushes to a closed tab.
- [ ] Quiet hours set for the device zone skip the push inside the window, and a
      push does not arrive when the window ends.
- [ ] Settings → turn off push, or sign out, removes the subscription from the
      server (row gone in `push_subscription`).

Record the browser, OS and the date next to the result. If a line fails, write
the symptom in `docs/KNOWN-GAPS.md` and keep push marked unproven.

## Calls on the tailnet

- 1-to-1 calls use TURN (`TURN_URL=turn:<host>:3478`) with the generated shared
  secret. Passing `--ip` to the secret script advertises the tailnet IP so
  relays work when the host sits behind NAT.
- Group calls need LiveKit over `wss://<host>:7880`. The compose file does not
  terminate TLS for LiveKit yet. Until LiveKit has a certificate, clear
  `LIVEKIT_URL` in `.env.production` to run 1-to-1 calls only, or front LiveKit
  with a TLS proxy and update `LIVEKIT_URL`. See `docs/KNOWN-GAPS.md`.

## Updates

```bash
scripts/backup.sh
git pull
scripts/prod-compose.sh up -d --build
```

The API entrypoint applies new migrations on start. Check logs with
`scripts/prod-compose.sh logs -f api` and run the real-device test again.

## Files on the host

| Path | Purpose |
| --- | --- |
| `.env.production` | Generated secrets and host URLs (gitignored, 0600) |
| `docker/coturn.prod.conf`, `docker/livekit.prod.yaml` | Generated call configs (gitignored, 0600) |
| `backups/` | Database dumps and media archives (gitignored) |
| `scripts/prod-compose.sh` | Compose wrapper that always passes `.env.production` |
| `scripts/generate-secrets.mjs` | Secret and config generator |
| `scripts/tailscale-serve.sh` | Tailnet-only HTTPS proxy setup |
| `scripts/backup.sh`, `scripts/restore.sh` | Backup and restore |
| `scripts/real-device-test.mjs` | Smoke test and manual checklist |
