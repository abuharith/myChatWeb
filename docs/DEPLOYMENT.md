# Deployment (Tailscale HTTPS)

VoidLink runs as a small Docker Compose stack on one machine and is published to
your tailnet over HTTPS with `tailscale serve`. Funnel is **not** used, so only
devices signed in to your tailnet can reach it. Shared links to people outside
the tailnet do not work.

The stack has: nginx (`web`), the API (`api`), PostgreSQL, Redis, an S3-compatible
media store (pgsty/silo, a MinIO fork), coturn and LiveKit.

## 1. Prerequisites

- A Linux or macOS host with Docker Engine and the Compose plugin.
- Tailscale installed and signed in on the host: `sudo tailscale up`.
- MagicDNS and HTTPS certificates turned on in the Tailscale admin console
  (DNS -> MagicDNS, DNS -> HTTPS Certificates).
- Node.js 22.12+ on the host (for the secret script, smoke checks and device test).
- The tailnet hostname and tailnet IP of the host:
  `tailscale ip -4` for the IP, and the machine name in the Tailscale admin
  console or `tailscale status` for `https://<host>.<tailnet>.ts.net`.

## 2. Generate secrets

```bash
node scripts/generate-secrets.mjs --host your-host.tailnet.ts.net --ip 100.x.y.z
```

`--ip` is required. It becomes `TAILSCALE_IP` in `.env.production`; compose
binds coturn and LiveKit RTC ports only on that address, and the generated call
configs advertise it (`external-ip` / `node_ip`). `LIVEKIT_URL` is set to
`wss://<host>:7443`: group-call signaling goes through Tailscale Serve on HTTPS
7443, because a browser on the HTTPS app blocks a plain `ws://` connection.

This writes three private files (mode 0600, gitignored):

- `.env.production` — passwords, JWT secrets, media signing secret, VAPID keys,
  `TAILSCALE_IP` and service URLs.
- `docker/coturn.prod.conf` — TURN shared secret, realm and `external-ip`.
- `docker/livekit.prod.yaml` — LiveKit keys and `node_ip`.

It refuses to overwrite existing files unless you pass `--force`. Keep these
files out of Git and backups you share. VAPID keys are generated here, so push
needs no extra step.

## 3. Preflight, then start

```bash
scripts/preflight.sh
scripts/prod-compose.sh up -d --build
```

`scripts/preflight.sh` checks Docker and Compose, Tailscale login, MagicDNS,
HTTPS certificates, `.env.production` values (empty, default or wrong
`TAILSCALE_IP`), `LIVEKIT_URL`, the generated call configs, free ports and disk
space. Each failure prints the exact fix. Fix every FAIL before starting. It
also gives a WARN (not a FAIL) when `ufw` or `firewalld` is active and the call
ports (TCP/UDP 3478, 5349, TCP 7880-7881, UDP 49160-49200 and 50000-50100) are
not allowed on `tailscale0`, and prints the exact allow commands.

The API container runs `prisma migrate deploy` before it starts listening and
then starts the API with `node --import tsx`. Both `prisma` and `tsx` are pinned
runtime dependencies in the image, so a start or restart never downloads
packages (no `npx`), even without internet. The first build takes a few minutes.
Port rules:

- `web` binds `127.0.0.1:8080`; `tailscale serve` fronts it on HTTPS.
- `minio` binds `127.0.0.1:9000`; `tailscale serve` fronts it on port 9443 for
  browser uploads. It is never reachable off the host except through Tailscale.
- `livekit` binds `127.0.0.1:7880`; `tailscale serve` fronts it on port 7443 so
  group-call signaling is `wss://<host>:7443`. LiveKit signaling is also
  published on `TAILSCALE_IP:7880` for the smoke check. Its RTC ports (TCP 7881,
  UDP 50000-50100) stay on `TAILSCALE_IP`.
- `coturn` publishes only on `TAILSCALE_IP`.
- `postgres`, `redis` and `api` publish no host ports.

Every service sets `restart: unless-stopped`, so Docker brings the stack back
after a reboot or power cut. Every service also uses Docker `json-file` log
rotation (`max-size: 10m`, `max-file: 3`, about 30 MB per container). The API
mounts `backups/` read-only for the admin health card; `scripts/prod-compose.sh`
creates that folder before Compose starts so Docker never makes it root-owned.

**Start on boot (one time).** `ops/voidlink-boot.service` is an example unit
that runs `scripts/boot.sh` after Docker, Tailscale and the network are up.
`scripts/boot.sh` runs `scripts/prod-compose.sh up -d`, waits for the API on
loopback, then runs `scripts/tailscale-serve.sh`. It is not installed for you:

```bash
cd /opt/voidlink
sudo cp ops/voidlink-boot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now voidlink-boot.service
```

Adjust `/opt/voidlink` in the unit if the project lives elsewhere. After a
reboot, run `scripts/verify-boot.sh`: it prints PASS or FAIL for all containers
running and healthy, `unless-stopped` restart policy, `https://<host>/v1/health`,
Tailscale Serve on 443, 9443 and 7443, and Funnel off.

## 4. HTTPS with Tailscale serve (no Funnel)

```bash
scripts/tailscale-serve.sh
```

The script:

- refuses to run if Funnel is already on for any port, or if a serve mount is
  shown as Funnel,
- refuses if `TAILSCALE_IP` is missing or does not match `tailscale ip -4`,
- serves `https://<host>` (port 443) from nginx on `127.0.0.1:8080`,
- serves `https://<host>:9443` from MinIO on `127.0.0.1:9000` for browser
  uploads (presigned `PUT` URLs point here),
- serves `https://<host>:7443` from LiveKit on `127.0.0.1:7880` for group-call
  signaling (WebSocket over HTTPS),
- checks that `tailscale serve status` lists all three ports (443, 9443, 7443)
  as tailnet only, prints both status commands, and checks `/v1/health` over
  HTTPS.

`tailscale serve` only exposes the service to your tailnet. Do not run
`tailscale funnel`. To confirm, `tailscale funnel status` must show that Funnel
is not enabled, and `tailscale serve status` must show 443, 9443 and 7443
without `(Funnel on)`. Test from a phone or another machine on the tailnet; a
device off the tailnet must not reach the URL.

**Stop and reset.** Stop the stack with `scripts/prod-compose.sh down` (data
volumes stay). Remove the HTTPS mounts with `tailscale serve reset`; this drops
443, 9443 and 7443, so run `scripts/tailscale-serve.sh` again after the stack is
up. If Funnel was turned on, `tailscale funnel reset` turns it off; check both
status commands afterwards.

## 5. Smoke checks

```bash
scripts/smoke.sh
```

Run after the stack is up. It checks:

- all seven containers are running and healthy,
- `https://<host>/v1/health` answers ok (the first request can wait up to 60 s
  while Tailscale fetches the certificate),
- the Socket.IO WebSocket upgrade works through nginx,
- a presigned upload, completion and download round-trip works (it creates a
  throwaway `smoke_*` account; remove it in Admin when done; on an invite-only
  server set `VOIDLINK_INVITE_CODE` to a valid code first),
- LiveKit answers on `http://<TAILSCALE_IP>:7880`, and LiveKit signaling works:
  it creates and deletes a throwaway `smoke-*` room over the Twirp HTTPS API at
  `https://<host>:7443` and upgrades the WebSocket over `wss://<host>:7443`. If
  this fails, the message prints the `LIVEKIT_URL` it expects
  (`wss://<host>:7443`) next to the value found in `.env.production`,
- the API entrypoint calls no package downloader, and `prisma` and `tsx` are
  installed in the image,
- coturn accepts TCP on `<TAILSCALE_IP>:3478`.

## 6. First admin

The demo seed refuses production, so register the first account in the app,
then promote it:

```bash
scripts/prod-compose.sh exec api npm run admin:first -w @voidlink/server -- <username-or-email>
```

The command runs with plain Node (`scripts/first-admin.mjs`), so it needs no
TypeScript tooling. Sign in again afterwards. The command clears that account's
sessions so the new role reaches the next access token.

Only the very first account on an empty database can register without a code.
After that, sign-up is invite-only in production (even before promotion): the
admin makes one-time or limited-use codes in **Admin -> Sign-up invites** and shares
`https://<host>/?invite=<code>` (see `docs/OWNER-GUIDE.md`, "Invite a friend").
The `signup_invites` migration only adds a table and keeps all data; run
`scripts/backup.sh` before updating anyway. `scripts/real-device-test.mjs`
creates two accounts, so set `VOIDLINK_INVITE_CODE` to a code with at least two
uses before running it on an invite-only server.

## 7. Backup and restore

Backup (database dump plus media volume archive) into `backups/`:

```bash
scripts/backup.sh
```

Use `--no-media` to skip the media archive. Files are mode 0600. The script
keeps the newest 7 database dumps and 7 media archives and removes older ones;
use `--keep=N` to change that.

**Off-machine copy.** Set the second place you choose in
`/etc/voidlink/backup.env`:

```bash
sudo mkdir -p /etc/voidlink
echo 'OFFSITE_BACKUP_DIR=/home/you/Syncthing/voidlink-backups' | sudo tee /etc/voidlink/backup.env
sudo chmod 600 /etc/voidlink/backup.env
```

`scripts/backup.sh` reads that file (or `OFFSITE_BACKUP_DIR=...` or
`--offsite=DIR`), copies the newest database dump and media archive there,
keeps the newest 7 of each kind there, and refuses a folder equal to `backups/`.
This works with a Syncthing folder, an external drive or any mounted disk. A
backup holds all private messages, photos and voice notes, plus password
hashes: sync it only to a device you trust, and never put `.env.production` or
`docker/*.prod.*` in it.

**Timers (one time).** `ops/` has the unit files: daily backup at 03:15 with
`Persistent=true`, and a monthly restore test on the first day at 04:30.

```bash
cd /opt/voidlink
sudo cp ops/voidlink-backup.service ops/voidlink-backup.timer \
        ops/voidlink-restore-test.service ops/voidlink-restore-test.timer \
        /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now voidlink-backup.timer voidlink-restore-test.timer
systemctl list-timers 'voidlink-*'
```

Adjust `/opt/voidlink` in the units if needed. The services run as root by
default; add `User=your-laptop-user` to a unit if that user is in the `docker`
group and you want the files owned by your account. Check results with
`journalctl -u voidlink-backup.service -n 30`.

`scripts/status.sh` now warns when the newest backup (local or off-machine) is
older than 2 days and when the disk reaches 85%. The Admin screen shows the
same newest-backup age in its Host health card.

**Restore test.** Restore the newest dump (or the given one) into a throwaway
database and compare row counts with the live database. The live database and
media are not changed:

```bash
scripts/restore-test.sh [backups/voidlink-db-<stamp>.dump]
```

It prints live and restored counts for users, conversations, participants,
messages, attachments and push subscriptions, and drops the throwaway
`voidlink_restore_test` database afterwards. A mismatch can also mean new
messages arrived after the backup; run it again while nobody is writing.

**Restore for real.** This overwrites the live database, stops the API during
the restore, and asks for confirmation unless `--yes` is passed:

```bash
scripts/restore.sh backups/voidlink-db-<stamp>.dump backups/voidlink-media-<stamp>.tar.gz
```

**Restore on a new laptop.** Copy the code, restore the three private files
(`.env.production`, `docker/coturn.prod.conf`, `docker/livekit.prod.yaml`) from
your separate secret copy, build the images, restore the newest dump and media
archive, then publish HTTPS:

```bash
scripts/preflight.sh
scripts/prod-compose.sh build api web
scripts/restore.sh --yes backups/voidlink-db-<stamp>.dump backups/voidlink-media-<stamp>.tar.gz
scripts/tailscale-serve.sh
scripts/verify-boot.sh
```

If the new laptop has a different tailnet IP, edit `TAILSCALE_IP` and the
generated call configs first. On a fresh tailnet with empty volumes you may run
`generate-secrets.mjs` without `--force` when no old files are present, or with
`--force` only when you copied old files and want new ones; never use `--force`
on the old laptop or any laptop that already has data.
The full step-by-step list is in [OWNER-GUIDE.md](OWNER-GUIDE.md).

## 8. Real-device test

From a second device on the tailnet (Node 22, no `npm install` needed):

```bash
node scripts/real-device-test.mjs https://your-host.tailnet.ts.net
```

The script registers two throwaway accounts (`rd_<time>_a/b`), runs automatic
checks (health, web delivery, REST send/read, live Socket.IO delivery and media
presign over HTTPS), then asks for a numbered two-device checklist answer per
step: pass, fail or skip. It writes the dated results to `docs/KNOWN-GAPS.md`
under "Real-device run" and prints the account names to remove in Admin.

Options: `--skip-web` skips the web shell check; `--no-write` leaves
`docs/KNOWN-GAPS.md` unchanged; `--dry-run` prints the checklist only with no
network calls or file changes.

## 9. Push notification checklist (prove it over HTTPS)

Push delivery through FCM was accepted twice in a cloud Chromium, but no
notification reached the service worker there. Treat push as **unproven** until
this list passes on two devices.

Setup is already done by the secret script (`VAPID_*` keys in `.env.production`);
open the HTTPS origin in Chrome and allow notifications when asked. On iPhone
and iPad, web push needs the app added to the Home Screen first (iOS 16.4 or
later): open the HTTPS origin in Safari, Share -> Add to Home Screen, then open
the home-screen icon and allow notifications there.

- [ ] Settings → Notifications shows the switch on and the browser reports a
      subscription.
- [ ] "Send test" shows "sent: 1" in the API log **and** a notification appears
      in the OS notification centre (not only in Chrome's own list).
- [ ] Chrome DevTools → Application → Service Workers shows the worker active
      and not in "waiting".
- [ ] DevTools → Application → Push Messaging → "Test push" reaches the worker
      and logs the payload.
- [ ] With the tab closed, a second account sends a message. The notification
      shows the VoidLink crest icon, the sender and preview text, and the OS
      plays sound if allowed.
- [ ] A second message in the same chat rings or vibrates again.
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
  secret. Coturn advertises `TAILSCALE_IP` as `external-ip`, and its ports
  publish only on that address. The host firewall must allow TCP/UDP 3478 and
  5349 and UDP 49160-49200 on the tailnet interface (`tailscale0`).
  `scripts/preflight.sh` warns and prints the exact commands when `ufw` or
  `firewalld` is active; with `firewalld`, adding `tailscale0` to the trusted
  zone opens all of these ports on the tailnet interface.
- Group calls use LiveKit signaling over `wss://<host>:7443` (Tailscale Serve
  to `127.0.0.1:7880`). Media stays on the tailnet IP: LiveKit publishes TCP
  7881 and UDP 50000-50100 on `TAILSCALE_IP`; the host firewall must allow TCP
  7880-7881 and UDP 50000-50100 on `tailscale0`. No host firewall port is
  needed for 7443: Tailscale Serve listens on the tailnet interface itself.
- Group calls over `wss://` were not yet tried on a real host or phone. If the
  room cannot be reached, the app shows "Group calls are not available right
  now." Clear `LIVEKIT_URL` in `.env.production` to run 1-to-1 calls only;
  1-to-1 calls never use LiveKit. See `docs/KNOWN-GAPS.md`.

## Sharing the laptop with friends (device sharing)

My tailnet is at its free limit (6 users) and belongs to someone else, so
friends cannot be invited into it. Share the laptop with each friend's own
Tailscale account instead. The friend steps are in [FRIENDS.md](FRIENDS.md).

1. Open the Tailscale admin console → **Machines**.
2. Find this laptop, open the `...` menu and choose **Share**.
3. Send the share link to your friend. They accept it while signed in to their
   own free Tailscale account.
4. Ask them to open `https://<host>`, send a photo, make a 1-to-1 call and try a
   group call. Test in that order with one friend before inviting more.

**What I can and cannot confirm.** Confirmed on the laptop itself: the stack
starts, `https://<host>` answers, uploads round-trip, and LiveKit and coturn
answer on the Tailscale IP. **Not confirmed through a device share:** whether a
shared device can reach the HTTPS link (443), the upload port (9443), LiveKit
signaling (7443) and the call ports (TCP/UDP 3478, 5349, TCP 7880-7881, UDP
49160-49200 and 50000-50100). `scripts/status.sh` shows the laptop side.

**If the share does not work:**

- **Fallback: a separate Tailscale account for hosting.** Make a new free
  Tailscale account, sign the laptop out and in again:
  `sudo tailscale logout && sudo tailscale up`, then sign in with the new
  account. The hostname changes, so rerun
  `node scripts/generate-secrets.mjs --host <new-host> --ip "$(tailscale ip -4)" --force`,
  then `scripts/preflight.sh`, `scripts/prod-compose.sh up -d --build` and
  `scripts/tailscale-serve.sh`. A new tailnet has 6 free users: the laptop plus
  five friends, invited by email from the admin console. Accounts, messages and
  media stay in the Docker volumes.
- **Known option, not built: a Tailscale sidecar container.** A small
  `tailscaled` container joined to its own tailnet inside compose would publish
  the ports and leave the laptop's Tailscale account alone. It is not in this
  repository.

## Keep the laptop awake

The app stops answering when the laptop suspends, sleeps or closes its lid.

- **Stop suspend on lid close (Linux, systemd):** in `/etc/systemd/logind.conf`
  set `HandleLidSwitch=ignore` and `HandleLidSwitchExternalPower=ignore`, then
  `sudo systemctl restart systemd-logind`. Restarting logind ends the desktop
  session, so do it when nothing else is open.
- **Stop idle suspend:**
  `sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target`.
- **Check:** `systemd-inhibit --list` shows what is blocking sleep;
  `systemctl status systemd-logind` shows the active lid settings.
- **After a reboot:** all containers come back on their own
  (`restart: unless-stopped`). Install `ops/voidlink-boot.service` once (see
  section 3) to run `scripts/boot.sh`, which starts the stack and runs
  `scripts/tailscale-serve.sh`. Check with `scripts/verify-boot.sh`; if ports
  443, 9443 or 7443 are missing, run `scripts/tailscale-serve.sh` again.
  `scripts/status.sh` prints containers, Serve, Funnel, disk space and the last
  backup date on one screen, with warnings for Funnel, a backup older than 2
days and a disk at 85%.

## Troubleshooting

- **HTTPS fails, no certificate, or `https://<host>` does not open.** HTTPS
  certificates are off in Tailscale. In the admin console open DNS -> HTTPS
  Certificates and enable it; then run `tailscale cert <host>` once,
  `scripts/preflight.sh` and `scripts/tailscale-serve.sh`. Check
  `tailscale serve status` lists 443 and 9443.
- **A friend cannot open the link at all.** Friends must be in your tailnet and
  signed in to Tailscale. Funnel is off on purpose; links do not work for people
  outside the tailnet. Invite them to the tailnet from the admin console. Check
  `tailscale funnel status` shows Funnel is not enabled.
- **Camera or microphone is blocked.** Browsers allow camera and microphone only
  on HTTPS (`https://<host>`). A plain `http://` address or an IP address is not
  a secure context, so permission is refused or the device is missing. Always
  use the Tailscale HTTPS URL.
- **Calls connect for some friends and not others.** That is usually the TURN
  relay: friends on strict NAT need it. Check `TAILSCALE_IP` matches
  `tailscale ip -4`, the generated `docker/coturn.prod.conf` has
  `external-ip=<that IP>`, and the host firewall allows UDP 3478, UDP 49160-49200
  and TCP 3478 on the tailnet interface. Run `scripts/smoke.sh` and read
  `scripts/prod-compose.sh logs coturn`. For group calls also allow TCP
  7880-7881 and UDP 50000-50100 on `tailscale0`.
- **A group call says "Group calls are not available right now."** Check that
  `LIVEKIT_URL=wss://<host>:7443` in `.env.production`, that
  `tailscale serve status` lists 7443 as tailnet only, that
  `tailscale funnel status` shows Funnel off, and read
  `scripts/prod-compose.sh logs livekit`. `scripts/smoke.sh` tests LiveKit
  signaling (room create over `https://<host>:7443`, WebSocket upgrade over
  `wss://<host>:7443`). 1-to-1 calls do not use LiveKit and keep working
  without it. An older `.env.production` may still say
  `LIVEKIT_URL=wss://<host>:7880`; browsers on an HTTPS page block that, so fix
  that one line and start the stack again:

  ```bash
  sed -i 's|^LIVEKIT_URL=.*|LIVEKIT_URL=wss://<host>:7443|' .env.production
  scripts/prod-compose.sh up -d
  ```

  Do not re-run `node scripts/generate-secrets.mjs --force` for this. `--force`
  changes the database password, so the API can no longer connect to the
  existing database.
- **Uploads fail (photo, video or voice note).** The presigned `PUT` goes
  directly to MinIO on `https://<host>:9443`. If `S3_PUBLIC_ENDPOINT` is wrong or
  port 9443 is not served, the browser shows a network error. Check
  `S3_PUBLIC_ENDPOINT=https://<host>:9443` and `WEB_ORIGIN=https://<host>` in
  `.env.production`, run `scripts/tailscale-serve.sh`, then `scripts/smoke.sh`.
- **No "Install app" or Home Screen option, or a plain browser icon is added.**
  The app must be opened over HTTPS on the tailnet host, not by IP address.
  Load the page once, then reload and try again; check that
  `https://<host>/manifest.webmanifest` opens as text and
  `https://<host>/icons/icon-192.png` shows the crest.
- **Push does not arrive.** Check, in order: the site is opened over HTTPS and
  notification permission is allowed; on iPhone, the app was opened from its
  Home Screen icon; the OS does not have Do Not Disturb on;
  Settings -> Notifications does not have quiet hours covering now; push is on
  for that device. Run Settings -> Send test and follow section 9.

## Updates

```bash
scripts/update.sh
```

`scripts/update.sh` prints each step in plain words: it checks for uncommitted
tracked files, runs `scripts/backup.sh`, tags the current `api` and `web`
images with a rollback tag, runs `git pull --ff-only`, rebuilds and restarts
with `scripts/prod-compose.sh up -d --build`, waits for loopback health, then
runs `scripts/smoke.sh`. If the health wait or smoke test fails, it restores the
old `voidlink-api:latest` and `voidlink-web:latest` tags and runs
`scripts/prod-compose.sh up -d --no-build`. It never touches `.env.production`
and never runs `generate-secrets.mjs`.

The rollback restores images only. Git stays at the new commit and database
migrations are not undone; the backup from step 2 is the way back for data.
The API entrypoint applies new migrations on start. Check logs with
`scripts/prod-compose.sh logs -f api` and run the real-device test again.

## Host health, disk guard and logs

The Admin screen has a read-only **Host health** card fed by
`GET /v1/admin/health` (admins only). It shows the API uptime, database and
media storage round trips, LiveKit and coturn probes, disk use (warning at 85%)
and the age of the newest backup in `backups/` (warning after 48 hours). The
API container probes LiveKit at `http://livekit:7880` and coturn at
`coturn:3478`, and reads `/app/backups` through a read-only bind mount. Disk use
is measured inside the API container (`DISK_PATH`, default `/`); change
`DISK_PATH` in `docker-compose.prod.yml` if that does not match the disk you
want to watch. `scripts/status.sh` gives the same disk and backup warnings on
the command line.

Every container rotates its logs with Docker `json-file`: three files of 10 MB
at most per container. Read logs with `scripts/prod-compose.sh logs -f api`.

## Files on the host

| Path | Purpose |
| --- | --- |
| `.env.production` | Generated secrets, host URLs and `TAILSCALE_IP` (gitignored, 0600) |
| `docker/coturn.prod.conf`, `docker/livekit.prod.yaml` | Generated call configs (gitignored, 0600) |
| `backups/` | Database dumps and media archives (gitignored) |
| `scripts/prod-compose.sh` | Compose wrapper that always passes `.env.production` |
| `scripts/generate-secrets.mjs` | Secret and config generator (`--host` and `--ip` required) |
| `scripts/preflight.sh` | Pre-start checks with exact fixes |
| `scripts/tailscale-serve.sh` | Tailnet-only HTTPS proxy setup |
| `scripts/smoke.sh` | Post-start health, socket, upload and call-port checks |
| `scripts/backup.sh`, `scripts/restore.sh`, `scripts/restore-test.sh` | Backup (keeps the newest 7, optional off-machine copy), restore, and restore test |
| `scripts/status.sh` | One-screen status with warnings: containers, Serve, Funnel, disk (85%), last backup (2 days) |
| `scripts/boot.sh`, `scripts/verify-boot.sh` | Start after boot and restore Serve; PASS/FAIL reboot check |
| `scripts/update.sh` | Backup, fast-forward pull, rebuild, wait, smoke test, image rollback on failure |
| `ops/*.service`, `ops/*.timer` | Example systemd units: start on boot, daily backup, monthly restore test (not installed for you) |
| `scripts/real-device-test.mjs` | Automated checks and two-device checklist |
| `docs/OWNER-GUIDE.md` | Plain-language handbook for the owner |
