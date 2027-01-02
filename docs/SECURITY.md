# VoidLink — Security

What this build protects, what it does not protect, and who can see what. This
is a small self-hosted app for a tailnet of friends, not a hardened public
service. Read the limits before trusting it with sensitive material.

## What is protected

### Accounts, sessions and recovery

- Passwords and recovery codes are stored only as Argon2id hashes. Recovery
  codes are shown once at sign-up or admin reset and are never stored in clear
  text.
- Access tokens are signed JWTs valid for 15 minutes (`tv` carries the account
  token version). Refresh tokens live in an `HttpOnly`, `Secure` (in
  production), `SameSite=Lax` cookie scoped to `/v1/auth`.
- `tokenVersion` is checked on every authenticated HTTP request and socket
  handshake. A ban, a password reset and "sign out all devices" bump it and
  close every live socket of the account.
- Sign-in and password reset do not reveal whether an account exists or is
  banned. Unknown names still run one dummy password/code hash check, and the
  ban state is returned only after a correct secret. Wrong secret and unknown
  account give the same `401` and message; a banned account with the right
  secret gives `403`.
- Recovery-code reset spends the old code, revokes every session and returns a
  new code once. Admin-issued codes replace the old code at once and are
  written to the moderation log.

### Rate limits

| Route group | Budget | Key |
| --- | --- | --- |
| `POST /v1/auth/register`, `login`, `reset-password` | 10 per minute | client IP |
| `POST /v1/auth/register` with an invite code (invite gate on) | 10 per minute | client IP |
| `POST /v1/auth/refresh`, `logout`, `GET /v1/auth/me` | 60 per minute | client IP |
| Every `/v1/admin/*` route (including admin recovery codes) | 60 per minute | signed-in admin account |
| `POST /v1/uploads/presign` and `/v1/uploads/:id/complete` | 40 per minute | client IP |
| `GET /v1/messages/search` | 30 per minute | signed-in account |
| `POST /v1/calls` | 6 per minute | signed-in account |
| Socket sends, edits, pins, forwards, reactions and typing | sliding window in process | account |

With `REDIS_URL`, the auth, session, admin, upload, search, invite-attempt and
call buckets are shared across API instances and survive a restart. The `auth`
limiter is off only when the server runs as a test server; the invite-attempt
limiter stays on there for requests that carry code. Socket limits are in memory
per API instance.

### Invite-only sign-up (WP-F F1)

- `INVITE_ONLY` defaults to on in production and off in development/test. Only
  the very first account on an empty database can register without a code, so
  the owner can create it and promote it with `admin:first`. From the second
  account on, every sign-up needs an unused, unrevoked, unexpired code from
  `signup_invites`, even before an admin is promoted.
- Codes are 16 URL-safe characters from 96 random bits. The gate checks and
  spends a code in the same transaction that creates the account, so one code
  cannot be used twice under a race. Refusals do not echo the submitted code.
- Invite codes never reach logs: the API logger redacts `invite` keys and
  `?invite=` values, revoke takes the row id (not the code), and nginx logs the
  path without the query string (`log_format voidlink`). The code is visible
  only to admins in the Admin screen and API, and on the registration form.
- The owner should run `scripts/backup.sh` before updating: the
  `signup_invites` migration is additive and keeps all data.

### Starred messages and Saved messages (WP-F F3)

- Message stars are private rows in `message_stars` keyed by `(messageId, userId)`.
  Star and unstar require active membership in the message's chat and return
  `404` for missing, hidden or foreign messages. `message:starred` goes only to
  the caller's user room. Conversation-room events (`message:new`,
  `message:update`) always carry `starred: false`, so another member's star
  state never reaches a room. The starred list applies the same active-member,
  block, hide, tombstone, view-once and encrypted checks as the pinned list.
- The `saved` chat is a `DIRECT` conversation with one participant. It is
  created with a per-account advisory lock so a double request cannot make two,
  and every route that reads it (messages, media, search, forward, star) checks
  active membership as usual, so no other account can open or list it. No call
  can be created in it because there is no other participant.
- The `message_stars` migration is additive and keeps all data. Run
  `scripts/backup.sh` before updating anyway.

### Link previews (WP-F F4)

- Preview fetches start on the server always and only through
  `apps/server/src/lib/link-preview.ts`. Only `http` and `https` are allowed,
  with no user name or password in the URL and at most 2048 characters. The
  host is resolved first; every DNS answer must be a public unicast address.
  Blocked: loopback (`127.0.0.0/8`, `::1`), private (`10/8`, `172.16/12`,
  `192.168/16`, `fc00::/7`), link-local including cloud metadata
  (`169.254.0.0/16`, `fe80::/10`), carrier-grade NAT and the Tailscale range
  (`100.64.0.0/10`), multicast, documentation, benchmarking and reserved
  ranges, IPv4-mapped and NAT64 forms, Teredo and 6to4. Any one blocked answer
  refuses the whole host. The socket is pinned to the checked address through
  a custom `lookup`, so a second DNS answer cannot swap in an internal address.
- Redirects are followed by hand, at most 3, and every hop is checked and
  resolved again before it is called. A redirect to a blocked address or a
  non-web scheme is refused, and that hop is never requested.
- No cookies are stored or sent, and `Authorization` is never sent. The request
  carries a fixed `User-Agent` (`VoidLinkLinkPreview/1.0`). Each reply is capped
  at 256 KiB for HTML and 2 MiB for the preview image, the whole request has a
  6-second deadline, and only `2xx` answers of the expected type are kept. A
  preview image must be PNG, JPEG, GIF or WebP by both its type header and its
  first bytes; the server never keeps SVG. A bad image is dropped and the text
  preview stays.
- The image is copied to our private storage and served by the API through a
  signed, time-limited URL. Readers never load anything from the linked site,
  so the site never sees their address. The account that sends the link does
  cause a server-side fetch: the site sees the server's address and the URL.
- Only the sender can remove a preview from their message; rows are flagged
  `removedAt`, never shown again, and the image route returns `404` for them.
  Preview HTML is parsed with a small tag/attribute reader (no script runs,
  no external parser library). Text is cleaned of tags, entity-decoded and cut
  to the column limits.
- The `20270102000000_link_previews` migration drops the old unique index on
  `link_previews.url`, adds `imageMime` and `removedAt`, adds a unique
  `(messageId, url)` index, and creates `link_preview_cache`. Existing rows are
  kept. Run `scripts/backup.sh` before updating anyway.

### Storage tools (WP-F F5)

- `GET /v1/admin/storage` and the two cleanup routes need the `ADMIN` role
  (`401` for guests, `403` for other signed-in accounts) and count against the
  admin limit. They return aggregate sizes, account names and attachment
  metadata only; no file names or message text.
- The cleanup is two-step: the preview only counts, and the delete route needs
  `confirm: true` in the body (`400` otherwise). `olderThanDays` is limited to
  1–3650. The cleanup removes only attachments with `purgedAt: null` whose
  message is not pinned. It reuses the same object purge and row tombstone as
  the media sweep; the media route answers `404` for a purged attachment.
- Every cleanup run that removes a file or has a failure writes a
  `DELETE_OLD_MEDIA` moderation-log row. The tool does not delete backups,
  message rows, stories, link-preview images or the link-preview cache; those
  limits are listed in [KNOWN-GAPS.md](KNOWN-GAPS.md).

### Data export (WP-F F6)

- `POST /v1/users/me/export` needs a signed-in account and is limited to 5
  exports per hour per account. Only one export per account is built at a time.
  The zip is stored in the private media bucket under `exports/<userId>.zip`
  with no public access; it is served only through `GET /v1/exports/:userId`
  with an HMAC token bound to the account id and a one-hour expiry.
- The export follows the same visibility rules as the chat list and the
  gallery: no tombstoned messages, no "delete for me" rows, no messages or
  media from blocked accounts, and no opened view-once media. Passwords,
  recovery codes, session tokens and other accounts' chats never enter the
  zip. The download route sets `no-store`, `nosniff` and a sandbox CSP.

### Quality-of-life items (WP-F F7)

- `POST /v1/conversations/:id/unread` is participant-scoped like pin and
  archive: a non-participant gets `403`, a guest `401`. It only changes the
  caller's own `participants.markedUnread` flag.
- The unread divider, mention chip, per-chat look, drafts and shortcuts help
  live on the device: drafts and chat look are in `localStorage` under
  `voidlink:draft:<userId>:<chatId>` and `voidlink:chat-look:<userId>:<chatId>`,
  and a draft is never sent until Send. Mention rendering uses text nodes only,
  like links; the chip is a style, not HTML.

### Conversations, media and admin access

- Every conversation, message, call, pin, reaction, edit, forward, media
  refresh and conversation-media request checks that the caller is an active
  participant of that conversation. Outsiders get `403` or `404` without data.
- Every socket event uses the same services. Chat sends, edits, pins, forwards,
  reactions, receipts and typing check membership; `conversation:join` joins a
  room only for an active participant; call and signaling events load the call
  through the caller's membership and check relay targets. Internal errors are
  logged, not echoed to the client; only `AppError` messages reach socket acks.
- Conversation media pages and the cross-chat gallery apply the same
  participant, block, hidden-message and tombstone checks as the message
  timeline. The gallery only returns media from chats where the caller is an
  active participant and the chat is not deleted; it cannot widen access by
  omitting or changing a chat id. Gallery type filters and search run inside
  that same scope and cannot return media from another chat. View-once rows in both lists carry no URL or
  thumbnail; only `POST /v1/attachments/:id/view` issues a one-time link, and
  it burns the item atomically so a second open gets `410`.
- Media delivery uses an HMAC-signed, time-limited `/v1/media/:id` URL.
  Attachment URLs default to 1 hour (`MEDIA_URL_TTL_SECONDS`, max 24 hours);
  view-once links are at most 300 seconds and are capped by the burn grace
  window. Story URLs expire with the story (24 hours) and are checked on every
  read. A signed URL works for anyone who holds it until it expires: treat it
  as a bearer link.
- Admin endpoints require the `ADMIN` role. They show reports, the reported
  message snapshot, account lookup (role, ban state, reports and moderation
  actions against that account) and aggregate stats. There is no general
  "read any conversation" admin endpoint.
- A blocked account is hidden from the blocker's participant list, messages,
  stories, calls, search and pinned list as described in
  [API.md](API.md). No account can read a direct or group conversation it has
  left.

### Uploads and served media

- `POST /v1/uploads/presign` accepts only allow-listed MIME types per kind and
  enforces size limits before a URL is issued: images 15 MB, video 100 MB,
  audio/voice/files 25 MB. The S3 bucket is private; the browser uploads with a
  presigned PUT that expires in at most 900 seconds (`UPLOAD_URL_TTL_SECONDS`).
- Before an upload is attached, the server reads the first bytes of the stored
  object and checks the real content against the declared type (JPEG, PNG, GIF,
  WebP, AVIF, MP4/MOV/M4A, WebM, Ogg, MP3, AAC, WAV, PDF, ZIP, plain text).
  HTML, XML and SVG markup is detected and refused, including when declared as
  `text/plain`. A mismatch is `400`; the upload stays `PENDING` and the sweep
  removes it later.
- Images are decoded and re-encoded with `sharp` (which drops EXIF/GPS);
  processing failures are a `400`, not an unhandled error. No client file name
  is stored or used: storage keys are generated as UUIDs plus an extension.
- `/v1/media/:id` answers with `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; sandbox` and
  `Cross-Origin-Resource-Policy: same-origin`. Photos, audio and video are
  `Content-Disposition: inline`; files are always
  `Content-Disposition: attachment` with a generated `voidlink-file.<ext>`
  name. Deleted, tombstoned, purged and expired media return `404` at once.

### Headers, CSP and CORS

- The web app is served by nginx behind Tailscale HTTPS. `docker/nginx.conf` is
  an envsubst template (`PUBLIC_HOST` filled at container start) and sends:
  - Content-Security-Policy:
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://${PUBLIC_HOST}:9443; media-src 'self' blob: https://${PUBLIC_HOST}:9443; font-src 'self' data:; connect-src 'self' https://${PUBLIC_HOST}:9443 wss://${PUBLIC_HOST}:7443; worker-src 'self' blob:; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
    `Referrer-Policy: strict-origin-when-cross-origin`, HSTS, a
    `Permissions-Policy` and `Cross-Origin-Opener-Policy: same-origin`.
  There is no inline script, `eval`, wildcard or third-party origin in the
  policy. The media host on 9443 and LiveKit on `wss://<host>:7443` are the only
  extra sources. Inline style attributes stay allowed because React sets them.
- The API sends helmet headers with a strict `default-src 'none'` CSP,
  `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`. Media responses
  override the CSP with the sandbox policy above.
- CORS and the socket.IO handshake allow only `WEB_ORIGIN` (the configured app
  origin). There is no wildcard and other origins get no
  `Access-Control-Allow-Origin` header.
- Cookies are `HttpOnly`, `SameSite=Lax`, scoped to `/v1/auth`; production sets
  `Secure`. JSON is never serialized into HTML pages.

### Logs

- The server logger removes sensitive fields before writing JSON: keys matching
  password, secret, token, authorization, cookie, recovery, credential, API key,
  private key or session id become `[redacted]`. Strings lose bearer tokens and
  signed URL query secrets (`token`, `sig`, `signature`, `key`, `code`,
  `X-Amz-Signature`, `X-Amz-Credential`, `X-Amz-Security-Token`). Error messages
  and stacks go through the same string scrub. Circular and very deep objects
  are cut.
- Request logs and error logs do not include request bodies or message text by
  design; if code is added that logs message content, scrubbing will not catch
  ordinary chat text.

## What is not protected

- **No end-to-end encryption.** The server stores readable message text and
  media objects. The API process, the database, the S3 store and anyone with
  access to the host or backups can read conversations and media. The
  `encrypted` flag is only a marker; there is no key exchange or client-side
  encryption in this build.
- **Host and tailnet trust.** Tailscale controls who can reach the ports. A
  tailnet member who can reach the host ports or tailscale serve endpoints is
  inside the network boundary. Anyone with root on the host, the Docker socket
  or `.env.production` can read secrets, the database and all media. The
  owner's backups are plain files, not encrypted.
- **Admin and moderator accounts.** An admin can read reported message bodies,
  account details and the moderation log, and can ban accounts or issue
  recovery codes. Keep admin accounts few and use strong passwords.
- **LiveKit and TURN.** Calls are encrypted between client and the LiveKit SFU
  (WebRTC DTLS-SRTP), but the SFU relays media and can see call metadata and,
  with host access, call media. TURN relays encrypted packets but sees IP
  addresses and timing.
- **Push notifications.** Message and call previews go through the browser push
  service (for example Mozilla or Google infrastructure), which sees the
  notification payload. Encrypted and view-once messages send only a generic
  preview; ordinary message text may be included (up to 140 characters).
- **File malware.** Uploads are checked for real type and images are re-encoded,
  but there is no antivirus scanner. PDFs, text files and ZIPs can contain
  malicious content. Files are served only as attachments with `nosniff` and a
  sandbox CSP; users still open them at their own risk. There is no server-side
  document preview or ZIP extraction.
- **Abuse limits are not DDoS protection.** Limits are per IP or account and
  are stored in memory unless Redis is set. A distributed attacker can still
  exhaust CPU, disk or bandwidth. Tailscale and the host firewall are the outer
  boundary.
- **No independent security audit or penetration test.** The checks here are
  unit/integration tests against the dev database and a local S3 stub. The nginx
  template and CSP were not run in a real Docker/nginx container in this
  build environment; the owner should confirm headers with `scripts/smoke.sh`
  and browser devtools after deploy.
- **Dependencies.** `zod` is 4.6.7 and Prisma is 7.10.1. `npm audit` with and
  without `--omit=dev` reports 0 vulnerabilities. This uses npm `overrides`
  for the Prisma CLI chain (`effect` 3.22.1, `mysql2` 3.25.0) and the local S3
  stub (`koa` 3.3.1). See [KNOWN-GAPS.md](KNOWN-GAPS.md#dependencies-13).

## Who can see what

| Data | Who can see it |
| --- | --- |
| Account profile, contacts, blocks, settings | The account itself; other members see public profile fields; admins see account lookup fields |
| Conversation messages and attachments | Active participants, plus an admin only for a message included in a report; host/database operators can read all data |
| Stories | Author, contacts per visibility, favourite contacts for close circle; author sees the viewer list |
| Calls and signaling | Participants of the call; host/LiveKit stores call metadata; TURN sees IP and timing |
| Recovery code | Shown once to the account or admin who created it; server stores only its hash |
| Signed media URL | Anyone holding the unexpired link; participants get it through authenticated endpoints |
| Reports and moderation log | Reporters see their own reports; admins see all reports, notes and actions against an account |
| Push subscription endpoint and keys | The owning account; the push service; admins do not get a subscription list endpoint |
| Server logs | Host operators; secrets and bearer/signed tokens are scrubbed before writing |
| Host health card | Admins only (API uptime, database/storage/call probes, disk and backup age) |
