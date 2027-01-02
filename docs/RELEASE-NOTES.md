# Release notes — first real-run build

Date: 2026-12-29 (status update)

## Usability pass done; real-phone check remains

The WP-P1 to WP-P7 usability pass is done. It covers the phone shell, chat,
calls, wide layouts, visual system, states and motion, and a full re-capture of
every screen at eight sizes. The 320 after screenshots are in
`docs/polish/after/`. The package table, measurements and limits are in
[POLISH-AUDIT.md](POLISH-AUDIT.md).

The remaining step is the 10-step real-phone check in
[POLISH-AUDIT.md](POLISH-AUDIT.md) ("Real-phone test script"). It has not been
run; all 10 steps are recorded NOT RUN. The pass was measured in headless
Chromium only. The on-screen keyboard, notch and home bar, installed mode,
touch gestures, real microphone and camera, calls between two phones, offline
send and push with the app closed still need the real-phone check.

## What the app does

VoidLink is a private chat and calling app for a small group. It runs on one
machine as a Docker Compose stack and is reachable only inside your Tailscale
tailnet over HTTPS.

- Accounts, sessions, presence, read receipts, search and jump to message.
- Invite-only sign-up: admins make one-time or limited-use codes with an expiry
  and share a `/?invite=<code>` link (on by default in production).
- Direct and group chats: replies, reactions, edit, forward, pins, mute,
  delete for me / everyone, group roles, members and invite links.
- Per-account pinned chats (up to 5, shown first) and archived chats, with an
  **Archived** row at the top of the chat list; a new message in a non-muted
  archived chat brings it back.
- Private starred messages (Star / Unstar in the message actions menu) with a
  **Starred** view that lists them by chat and jumps to the message, plus a
  private **Saved messages** chat with yourself for notes and files.
- Link previews in messages: a title, site name and copied image for plain
  http(s) links, fetched on the server through an SSRF-safe fetcher and cached;
  the sender can remove a preview.
- Admin storage tools: a Storage panel shows chat-media totals, the top accounts
  and largest files, the host disk use with a warning banner at 85% full, and a
  safe old-media cleanup that counts first and deletes only after a confirm.
- Data export: Settings → Privacy → **Download my data** builds a zip with the
  profile and settings, chat history and a media list, behind a signed link
  that works for 1 hour; one export at a time, up to 5 per hour.
- Quality-of-life items: **Mark as unread** in chat details, a "N new messages"
  divider with **Jump to first unread**, your own `@mention` highlighted in
  group chats, per-chat accent and wallpaper (on this device), saved drafts per
  chat, and a `?` keyboard-shortcuts help dialog on desktop.
- Media: photo, video, voice-note and file uploads with compression,
  thumbnails, blurhash, view-once burn, lightbox and a Shared media panel in
  each chat.
- 1-to-1 audio and video calls over WebRTC with TURN relay, group calls through
  LiveKit, screen share and picture-in-picture in the web client.
- Stories (24 h), contacts, blocks, reports, admin moderation, settings,
  quiet hours and device sessions.
- Web Push subscriptions and quiet hours; push delivery through FCM is still
  unproven end to end.

## Run it for friends in five commands

Prerequisites: a host with Docker Engine and Compose v2, Node 22, Tailscale
signed in, MagicDNS and HTTPS certificates on in the Tailscale admin console,
and your tailnet hostname (for example `your-host.tailnet.ts.net`).

```bash
1. node scripts/generate-secrets.mjs --host your-host.tailnet.ts.net --ip "$(tailscale ip -4)"
2. scripts/preflight.sh && scripts/prod-compose.sh up -d --build
3. scripts/tailscale-serve.sh
4. scripts/smoke.sh
5. scripts/prod-compose.sh exec api npm run admin:first -w @voidlink/server -- <username>
```

Register the first account at `https://your-host.tailnet.ts.net`, promote it
with command 5, then sign in again. Friends install Tailscale, sign in to their
own free account, accept the laptop share (see [FRIENDS.md](FRIENDS.md)) and
open the same URL. Funnel is off, so only tailnet members and devices you share
the laptop with can reach it. Details and fixes are in [DEPLOYMENT.md](DEPLOYMENT.md).

## Verified on a real host

The owner ran the stack on a Linux laptop (Docker 29, Compose v5, Node 22,
Tailscale):

- `scripts/generate-secrets.mjs`, `scripts/preflight.sh`,
  `scripts/prod-compose.sh up -d --build` and `scripts/tailscale-serve.sh`
  started the stack after three fixes (storage image, `admin:first`, smoke
  timeout), now merged.
- The app answered over Tailscale HTTPS. Health, the upload round trip, and
  LiveKit and coturn reachable on the Tailscale IP passed.
- An account was created in a browser and promoted with `admin:first`.

## Verified in this build VM (no Docker, Compose or Tailscale)

- `npm run verify` passes all 11 checks: shared/server/web typechecks, hosted
  files have no dev defaults, server tests, web tests, media verification and
  the web build.
- Step 0 browser run-through (embedded PostgreSQL/S3, two Chromium profiles):
  sign-in and out, live text, read receipts, search and jump, photo, video and
  voice-note send and play, view-once burn, reply, 1:1 call invite, banner,
  accept and hang up, story post and view count, contacts, block and report,
  admin dismiss and ban, settings persistence.
- `scripts/real-device-test.mjs` against the local API: 10 of 10 automatic
  checks passed (health, register, direct chat, REST send/read, WebSocket
  connect, socket send ack, live delivery, presign). The checklist writer ran
  twice with every step recorded NOT RUN.
- Scripts pass `bash -n` and `node --check`; secret generation and preflight
  ran in a temporary folder without Docker or Tailscale.

## Not verified yet

- The app on a phone, and with a second person joining through a shared laptop
  (Tailscale device sharing). All 18 checklist steps in
  `scripts/real-device-test.mjs` are NOT RUN.
- 1:1 audio and video media flow, screen share, picture-in-picture.
- Group calls over `wss://`: the stack now publishes LiveKit signaling through
  Tailscale Serve on HTTPS 7443, but it has not been tried on a real host or
  phone yet. If it fails, the app shows "Group calls are not available right
  now." and 1-to-1 calls keep working.
- Voice-note recording on a phone; photo and video send from a phone.
- Push notification arriving on a phone with the app closed.
- Backup, scheduled backup and restore (`scripts/backup.sh`,
  `scripts/restore.sh`) on a real host.

## Remaining known gaps, ranked by likelihood a friend will hit them

1. **Push may not arrive with the app closed.** Delivery through FCM is
   unproven; permission, OS Do Not Disturb and HTTPS decide.
2. **Group calls over `wss://` are untested.** They now use LiveKit behind
   Tailscale Serve on port 7443; if the connection fails, the app shows "Group
   calls are not available right now." Clear `LIVEKIT_URL` to run 1-to-1 calls
   only.
3. **Calls connect for some friends and not others.** Friends on strict NAT need
   TURN; the host firewall must allow TCP/UDP 3478 and 5349, TCP 7880-7881 and
   UDP 49160-49200 and 50000-50100 on the tailnet interface, and each friend
   must be in the tailnet.
4. **Friends outside the tailnet cannot open the app or invite links.** Funnel
   is off on purpose; share the laptop with their own Tailscale account first
   (see [DEPLOYMENT.md](DEPLOYMENT.md)).
5. **Uploads fail if `S3_PUBLIC_ENDPOINT` or Tailscale serve on port 9443 is
   wrong.** The presigned `PUT` goes straight to MinIO on
   `https://<host>:9443`.
6. **The production dependency audit is clear.** Prisma is now 7.10.1 and zod
   is 4.6.7. Two npm overrides keep the Prisma 7.10.1 CLI chain patched. The
   full audit still lists development-only test and S3-stub findings; see
   KNOWN-GAPS.
7. **Smaller gaps.** The Shared media panel and the Media dock tab gallery
   page older items on demand and list photos, videos, voice notes, files and
   view-once items; the gallery has type filters and a search by chat name or
   file type; the call-ended note clears after 4 seconds. The full list is in
   [KNOWN-GAPS.md](KNOWN-GAPS.md).
