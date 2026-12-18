# Release notes — first real-run build

Date: 2026-12-18

## What the app does

VoidLink is a private chat and calling app for a small group. It runs on one
machine as a Docker Compose stack and is reachable only inside your Tailscale
tailnet over HTTPS.

- Accounts, sessions, presence, read receipts, search and jump to message.
- Direct and group chats: replies, reactions, edit, forward, pins, mute,
  delete for me / everyone, group roles, members and invite links.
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
with command 5, then sign in again. Friends install Tailscale, sign in to your
tailnet and open the same URL. Funnel is off, so only tailnet members can reach
it. Details and fixes are in [DEPLOYMENT.md](DEPLOYMENT.md).

## Verified and not verified on real devices

Verified in this build VM (no Docker, Compose or Tailscale here):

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
- This round's fixes: the shared media panel and the non-blocking call-ended
  note are covered by server and jsdom tests; the scripts pass `bash -n` and
  `node --check`; secret generation and preflight ran in a temporary folder
  without Docker or Tailscale.

Not verified on real devices (all 18 checklist steps in
`scripts/real-device-test.mjs` are NOT RUN):

- 1:1 audio and video media flow, screen share, picture-in-picture.
- Group calls (need LiveKit TLS `wss://`, which is not provided yet).
- Voice-note recording on a phone; photo and video send from a phone.
- Push notification arriving on a phone with the app closed.
- Production image build and stack start, `scripts/preflight.sh`,
  `scripts/smoke.sh`, backup and restore on a real host.

## Remaining known gaps, ranked by likelihood a friend will hit them

1. **Push may not arrive with the app closed.** Delivery through FCM is
   unproven; permission, OS Do Not Disturb and HTTPS decide.
2. **Group calls do not work yet.** They show "Group calls are not configured
   on this server" until LiveKit has TLS (`wss://`). Keep 1-to-1 calls only or
   put a TLS proxy in front.
3. **Calls connect for some friends and not others.** Friends on strict NAT need
   TURN; the host firewall must allow TCP/UDP 3478 and 5349 and UDP 49160-49200
   on the tailnet interface, and each friend must be in the tailnet.
4. **Friends outside the tailnet cannot open the app or invite links.** Funnel
   is off on purpose; invite them to the tailnet first.
5. **First hosted start is untested.** The compose stack was never built or
   started here; run `scripts/preflight.sh` before and `scripts/smoke.sh` after
   `up`, and see Troubleshooting in DEPLOYMENT.md.
6. **Uploads fail if `S3_PUBLIC_ENDPOINT` or Tailscale serve on port 9443 is
   wrong.** The presigned `PUT` goes straight to MinIO on
   `https://<host>:9443`.
7. **Two high-severity npm audit findings remain.** Fixing `zod` needs zod 4;
   fixing `effect` and `deepmerge-ts` needs Prisma 7. Both are breaking majors
   and are logged in KNOWN-GAPS.
8. **Smaller gaps.** The Shared media panel shows the newest 60 items per chat
   and there is no cross-chat gallery; view-once items are not listed there;
   the Media dock tab only points to the chat panel; the call-ended note clears
   after 4 seconds. The full list is in [KNOWN-GAPS.md](KNOWN-GAPS.md).
