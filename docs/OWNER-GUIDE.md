# Owner's guide

This page is the short handbook for the person who runs VoidLink on the laptop.
It uses the real scripts in `scripts/` and the unit files in `ops/`.
If the project is not in `/opt/voidlink`, change that path in the unit files.

## First start

1. Make the secrets once (only for a brand new install):

   ```bash
   cd /opt/voidlink
   node scripts/generate-secrets.mjs --host your-host.tailnet.ts.net --ip "$(tailscale ip -4)"
   ```

2. Check the machine, start the stack, publish HTTPS and run the smoke checks:

   ```bash
   scripts/preflight.sh
   scripts/prod-compose.sh up -d --build
   scripts/tailscale-serve.sh
   scripts/smoke.sh
   ```

3. Register the first account in the app, then make it the admin and sign in
   again:

   ```bash
   scripts/prod-compose.sh exec api npm run admin:first -w @voidlink/server -- <username>
   ```

   The very first account is free on an empty server: leave **Invite code**
   blank in the Create account form. After that, sign-up is invite-only: make
   codes in Admin -> Sign-up invites (see "Invite a friend").

4. Run the checks again later with `scripts/verify-boot.sh` and
   `scripts/status.sh`.

Never run `node scripts/generate-secrets.mjs --force` on a laptop that already
has data. It changes the database password. The only exception is a brand new
laptop with empty Docker volumes and no data yet.

## Start and stop

- **Start:** `scripts/boot.sh` starts the containers, waits for the API, then
  runs `scripts/tailscale-serve.sh`. For containers only, use
  `scripts/prod-compose.sh up -d`.
- **Stop:** `scripts/prod-compose.sh down`. This keeps all data in Docker
  volumes.
- **Status:** `scripts/status.sh` shows containers, Tailscale Serve, Funnel,
  disk space, the last backup and warnings.
- **Check after a reboot:** `scripts/verify-boot.sh` prints PASS or FAIL for
  containers, restart policy, HTTPS health, Tailscale Serve ports and Funnel.

## Start on boot (one time)

The files in `ops/` are examples. They are not installed for you.

```bash
cd /opt/voidlink
sudo cp ops/voidlink-boot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now voidlink-boot.service
```

The unit runs `scripts/boot.sh` after Docker, Tailscale and the network are up.
Every container also has `restart: unless-stopped`, so Docker brings it back
after a reboot. To test it, reboot the laptop, wait a minute, then run
`scripts/verify-boot.sh`.

## Update

```bash
cd /opt/voidlink
scripts/update.sh
```

The script prints each step in plain words:

1. Checks that tracked files have no uncommitted changes and that
   `.env.production` exists.
2. Runs `scripts/backup.sh`.
3. Saves the current `api` and `web` images with a rollback tag.
4. Runs `git pull --ff-only`.
5. Rebuilds and restarts the stack with `scripts/prod-compose.sh up -d --build`.
6. Waits for `http://127.0.0.1:8080/v1/health`.
7. Runs `scripts/smoke.sh`.

If the health wait or the smoke test fails, the script tags the old images back
to `voidlink-api:latest` and `voidlink-web:latest` and starts the stack with
`up -d --no-build`. It never touches `.env.production` and never runs
`generate-secrets.mjs`.

The rollback restores the old images only. The Git checkout and any database
migrations stay at the new version. If you must undo the code too, run
`git log --oneline` and revert the new commits, or restore the backup from
step 2 (`scripts/restore.sh`). Logs are in `scripts/prod-compose.sh logs api`.

## Back up

```bash
scripts/backup.sh
```

This writes a database dump and a media archive into `backups/` and keeps the
newest 7 of each. Use `--no-media` to skip photos and voice notes, or
`--keep=N` to change how many are kept.

**Off-machine copy.** Choose a second place: a Syncthing folder, a mounted
external drive, or another disk. Put the folder path in
`/etc/voidlink/backup.env`:

```bash
sudo mkdir -p /etc/voidlink
echo 'OFFSITE_BACKUP_DIR=/home/you/Syncthing/voidlink-backups' | sudo tee /etc/voidlink/backup.env
sudo chmod 600 /etc/voidlink/backup.env
```

`scripts/backup.sh` reads that file, copies the newest database dump and media
archive to the folder, and keeps the newest 7 there too. You can also pass
`scripts/backup.sh --offsite=/path/to/folder` by hand. A backup holds every
private message, photo and voice note. Sync it only to a device you trust.
Keep `.env.production`, `docker/coturn.prod.conf` and `docker/livekit.prod.yaml`
out of that folder. They hold secrets; keep a separate copy on an encrypted USB
drive.

**Timer (one time).** Install the daily backup timer and the monthly restore
test timer:

```bash
cd /opt/voidlink
sudo cp ops/voidlink-backup.service ops/voidlink-backup.timer \
        ops/voidlink-restore-test.service ops/voidlink-restore-test.timer \
        /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now voidlink-backup.timer voidlink-restore-test.timer
systemctl list-timers 'voidlink-*'
```

The backup runs daily at 03:15 (with up to 5 minutes spread) and the restore
test runs on the first day of each month at 04:30. Both catch up after the
laptop was off (`Persistent=true`). Units run as root; add `User=your-laptop-user`
to the service files if you want the backup files owned by your account (that
user must be in the `docker` group). View results with
`journalctl -u voidlink-backup.service -n 30` and
`journalctl -u voidlink-restore-test.service -n 30`.

`scripts/status.sh` warns when the newest backup is older than 2 days or the
disk is 85% full. The Admin screen also shows the newest backup age.

## Restore

**Restore test (safe).** This uses a throwaway database and does not touch live
data:

```bash
scripts/restore-test.sh
```

It restores the newest dump, compares row counts for users, conversations,
participants, messages, attachments and push subscriptions, then drops the
throwaway database. Run it monthly or after any backup you do not trust. A
mismatch can also mean new messages arrived after the backup; run it again
when nobody is writing.

**Restore for real (same laptop).** This replaces the live database and stops
the API during the restore:

```bash
scripts/restore.sh backups/voidlink-db-<stamp>.dump backups/voidlink-media-<stamp>.tar.gz
```

It asks for confirmation. Add `--yes` to skip the question. Leave out the media
archive to restore the database only.

**Restore on a new laptop.** Do this when the old laptop is lost or broken.

1. Install Docker Engine with Compose v2, Node.js 22.12+ and Tailscale. Sign in to
   Tailscale and turn on MagicDNS and HTTPS certificates in the Tailscale admin
   console. Run `sudo tailscale up`.
2. Get the code and the three private files:
   - `git clone <repo> /opt/voidlink` (or copy the project folder).
   - Copy `.env.production`, `docker/coturn.prod.conf`, and
     `docker/livekit.prod.yaml` from your secret copy (USB drive or password
     manager). Set mode 600: `chmod 600 .env.production docker/coturn.prod.conf docker/livekit.prod.yaml`.
   - If the new laptop has a different tailnet IP, edit `TAILSCALE_IP` in
     `.env.production` and the `external-ip` line in `docker/coturn.prod.conf`
     and the `node_ip` line in `docker/livekit.prod.yaml` to the new IP. If the
     hostname changed, also edit `PUBLIC_HOST`, `WEB_ORIGIN`,
     `S3_PUBLIC_ENDPOINT` and `LIVEKIT_URL` to the new host.
   - For a brand new tailnet with empty Docker volumes, you may instead run
     `node scripts/generate-secrets.mjs --host <new-host> --ip "$(tailscale ip -4)" --force`
     to make new files and copy them to your secret store. This is safe only
     because the new laptop has no data volumes yet. Everyone will sign in
     again and push must be turned off and on again on each device.
3. Copy the newest `voidlink-db-*.dump` and `voidlink-media-*.tar.gz` from the
   off-machine folder or USB drive into `backups/`.
4. Check the machine, build the images, restore the files, publish HTTPS and
   run the checks:

   ```bash
   cd /opt/voidlink
   scripts/preflight.sh
   scripts/prod-compose.sh build api web
   scripts/restore.sh --yes backups/voidlink-db-<stamp>.dump backups/voidlink-media-<stamp>.tar.gz
   scripts/tailscale-serve.sh
   scripts/verify-boot.sh
   scripts/smoke.sh
   ```

5. Sign in on your phone. If push stops, open Settings -> Notifications and
   turn push off and on again (the browser subscription may belong to the old
   install). Install the boot and backup timers from this guide.

## Add a friend

VoidLink is private: a friend needs Tailscale and a share of your laptop, not
only the link.

1. In the Tailscale admin console open **Machines**, find your laptop, open its
   `...` menu and choose **Share**.
2. Send the share link. Your friend accepts it while signed in to their own free
   Tailscale account and installs Tailscale on their phone or computer.
3. Send them `docs/FRIENDS.md` and the address `https://<host>`, plus an invite
   link. Open Admin -> Sign-up invites, set the uses (1 for one person) and the
   days, choose **Create code**, then **Copy link**. The link looks like
   `https://<host>/?invite=<code>` and opens the registration form with the code
   filled in. Revoke a code at any time; accounts made with it stay.
4. They create an account, save the recovery code, add the app to their Home
   Screen and allow microphone, camera and notifications.
5. Ask them to send a photo and try a call. The free tailnet allows 6 users;
   sharing the laptop does not use a user seat.

## Invite a friend

Sign-up is invite-only in production (`INVITE_ONLY` is on by default). Only the
very first account on an empty server can register without a code: leave
**Invite code** blank in the Create account form. Run `admin:first` right after,
then make codes for everyone else.

1. Open **Admin -> Sign-up invites**.
2. Set **Uses** (1 is a single-use code) and **Days** until it expires.
3. Choose **Create code**, then **Copy link** (or **Copy code**).
4. Send the link `https://<host>/?invite=<code>` to your friend.
5. Choose **Revoke** to stop a code early. Accounts already made with it stay.

Codes are shown only in the Admin screen and are never written to logs. To
allow open sign-up again, set `INVITE_ONLY=false` in `.env.production` and
restart the stack; not recommended while the host is shared with many people.

## Remove a friend

1. In the Tailscale admin console open **Machines**, select your laptop, open
   **Shared with** (or the share menu) and remove that friend. They lose the
   network path at once.
2. In the VoidLink Admin screen look up their account and choose **Ban**.
   This ends their sessions, closes live sockets and deletes their push
   subscriptions.
3. If they were invited to your tailnet directly, remove them from the tailnet
   in the Tailscale admin console as well.

## Common problems

- **The app does not open because the laptop is asleep or off.** Wake the
  laptop and keep it awake: follow "Keep the laptop awake" in
  `docs/DEPLOYMENT.md` (lid switch and idle suspend off). Check with
  `scripts/status.sh`. After a power cut, run `scripts/boot.sh`, then
  `scripts/verify-boot.sh`.
- **The app does not open because Tailscale is off.** On the laptop run
  `sudo tailscale up` and `scripts/tailscale-serve.sh`. On the phone open the
  Tailscale app and turn the VPN switch on. Run `scripts/verify-boot.sh` on the
  laptop: it checks HTTPS, ports 443, 9443 and 7443, and that Funnel is off.
- **A call has no sound.** Allow microphone and camera for the HTTPS address in
  the browser, check the phone is not on silent, and pick the right speaker or
  headset. On the laptop run `scripts/preflight.sh` to check the firewall rules
  for the call ports (TCP/UDP 3478, 5349, TCP 7880-7881, UDP 49160-49200 and
  50000-50100 on `tailscale0`). Run `scripts/smoke.sh` to check LiveKit and
  coturn. For a group call, make sure `LIVEKIT_URL=wss://<host>:7443`.
- **A port is already in use (for example by Syncthing).** `scripts/preflight.sh`
  prints the busy ports (8080, 9000, 3478, 5349, 7880, 7881). Find the program
  with `sudo ss -ltnup | grep -E '8080|9000|3478|5349|7880|7881'`. Change that
  program's port (in Syncthing: Settings -> GUI) or stop it, then run
  `scripts/prod-compose.sh up -d` and `scripts/preflight.sh` again.
- **Someone forgot their password.** On the sign-in screen choose
  **Forgot password?**, enter the username or email, the 16-character recovery
  code from sign-up, and a new password. If the code is lost, an admin opens
  Admin -> Find an account -> **New recovery code** and gives the new code to
  the owner in person. If the only admin is locked out and no other admin
  exists, there is no in-app way back in: restore a backup or fix the account
  on the host.

## Health card and logs

The Admin screen has a read-only **Host health** card. It shows the API,
database, media storage, LiveKit, coturn, disk free space (warn at 85%) and the
newest backup age (warn after 48 hours). It is fed by `GET /v1/admin/health`,
which only admins can call. Reload the Admin screen to check again.

Container logs use Docker `json-file` rotation: at most three files of 10 MB per
container. Read logs with `scripts/prod-compose.sh logs -f api` (or `web`,
`postgres`, `livekit`, `coturn`). List disk use with `docker system df`. If the
disk reaches 85%, free space: remove old files, run `scripts/backup.sh` to copy
the newest backup off the laptop, then delete old files from `backups/` (keep
at least two recent ones off-machine).
