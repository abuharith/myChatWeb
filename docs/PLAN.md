# VoidLink — Phase 1: Plan

**Version:** 0.1 · **Status:** awaiting confirmation before Phase 2

---

## 1. Moodboard (in words)

**Feeling.** Standing inside a dead titan's ribcage, adrift in a nebula. The room is
obsidian — not flat black, but a stone that drinks light — and everything structural is
edged in a single hairline of old gold, like inlaid funerary script. Light does not
flood the space; it _leaks_ from six gem sockets and from the slow drift of purple gas
outside the walls.

**Palette impression.** Near-black violet base. Purple is the _energy_ (calls, focus,
primary action). Gold is the _civilisation_ (borders, active states, titles, the crest).
The six gems are the only saturated full-chroma colours in the product — they read as
jewellery set into armour, never as status badges.

**Texture.** Three layers stacked on every panel: (1) a 3% opacity film grain,
(2) 1px gold hairlines at 12–22% alpha with a soft inner highlight on the top edge,
(3) a faint radial bloom behind the active element. Surfaces are chamfered, not rounded:
corners are cut at 8–14px with an angled armour-plate silhouette (`clip-path`), and
bubbles carry a 1px gold chamfer along the sending edge only.

**Motion language.** Heavy, slow, inevitable — the movement of something massive
waking up, not a bouncy consumer app.

- Inertia-first easing: `cubic-bezier(0.16, 1, 0.3, 1)` for entrances, `cubic-bezier(0.7, 0, 0.84, 0)` for exits.
- Nothing scales above 1.06. Nothing bounces. Nothing spins faster than 40s per revolution.
- Light travels along edges (gold sweep), never across whole panels.
- Destruction is beautiful: Dust Dissolve turns removal into drifting embers.
- Every effect has a still, reduced-motion equivalent that keeps the state change legible.

**Sound.** A cathedral low end: 40–90 Hz thud on send, a struck crystal at 2.4 kHz for
receive, a rising harmonic swell for calls. Master bus at −18 LUFS. Off by default.

**Signature.** A six-gem ring dock, each gem in a gold socket; a colossal armoured
silhouette barely visible behind the chat; a violet-gold pointer glow that follows the
cursor across panels.

**Anti-goals.** No flat #121212 "dark mode", no rounded-3xl chat bubbles, no WhatsApp /
Discord / Telegram geometry, no third-party character, logo or trademarked silhouette.
The logo is original: a six-facet gem ring beneath a three-prong gold crest.

---

## 2. Design tokens (summary)

Full reference: [DESIGN-TOKENS.md](DESIGN-TOKENS.md). Everything ships as CSS custom
properties on `:root` and is mirrored into Tailwind theme tokens, so the Phase 7
"theme intensity" and "reduced motion" settings can retune the product at runtime.

```css
:root {
  /* Void scale */
  --void-black: #05030a;
  --abyss: #0d0715;
  --obsidian: #141020;
  --basalt: #1c1729;
  /* Titan purple */
  --titan-purple-900: #2a0f45;
  --titan-purple-700: #4b1d7a;
  --titan-purple-500: #7b2fbe;
  --titan-purple-300: #a768e8;
  /* Armour gold */
  --titan-gold-700: #8a6e14;
  --titan-gold-500: #c9a227;
  --titan-gold-300: #f2d472;
  /* Semantic */
  --ember: #ff5a1f;
  --ash: #8c8599;
  --bone: #ede7f6;
  /* Six power gems */
  --gem-violet: #9b5cff;
  --gem-azure: #3fa9ff;
  --gem-emerald: #2fd39b;
  --gem-amber: #ffb63d;
  --gem-crimson: #ff4d6d;
  --gem-cyan: #3fe0e0;
  /* Structure */
  --hairline: rgba(201, 162, 39, 0.18);
  --glass: rgba(20, 16, 32, 0.62);
  --blur-panel: 18px;
  --noise-opacity: 0.035;
  /* Motion */
  --ease-inertia: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-collapse: cubic-bezier(0.7, 0, 0.84, 0);
  --dur-fast: 140ms;
  --dur-base: 260ms;
  --dur-slow: 520ms;
  --dur-dissolve: 1200ms;
}
```

Low-power mode sets `--noise-opacity:0`, `--blur-panel:0px`, halves particle counts and
freezes the nebula shader. `prefers-reduced-motion` removes parallax, portals and the
dust dissolve (replaced by a 180ms opacity fade).

---

## 3. Folder structure

```
voidlink/
├─ package.json                     # pnpm workspace root, turbo-free scripts
├─ pnpm-workspace.yaml
├─ tsconfig.base.json               # strict:true, noUncheckedIndexedAccess
├─ .env.example
├─ .editorconfig  .prettierrc  eslint.config.js
├─ docker-compose.yml               # web, server, postgres, redis, minio, coturn
├─ docs/
│  ├─ PLAN.md                       # this file
│  ├─ DESIGN-TOKENS.md
│  ├─ API.md                        # REST + socket contract (phase 3 fills bodies)
│  └─ DEPLOYMENT.md                 # phase 7
├─ infra/
│  ├─ coturn/turnserver.conf
│  ├─ minio/init.sh                 # bucket + CORS bootstrap
│  └─ nginx/voidlink.conf           # TLS termination + websocket upgrade
│
├─ apps/server/
│  ├─ prisma/
│  │  ├─ schema.prisma              # canonical data model (this phase)
│  │  ├─ migrations/
│  │  └─ seed.ts                    # 3 demo users, 1 group, 1 call log
│  ├─ src/
│  │  ├─ index.ts                   # bootstrap: http + socket + workers
│  │  ├─ app.ts                     # express app, middleware chain
│  │  ├─ config/                    # env parsing (zod), constants
│  │  ├─ lib/                       # prisma, redis, s3, jwt, argon2, logger, errors
│  │  ├─ http/
│  │  │  ├─ routes/                 # auth, users, contacts, conversations, messages,
│  │  │  │                          # uploads, calls, stories, reports, admin, push
│  │  │  ├─ controllers/            # thin: parse → service → serialize
│  │  │  ├─ middleware/             # authGuard, validate(zod), rateLimit, csrf,
│  │  │  │                          # errorHandler, requestId, cors
│  │  │  └─ serializers/            # DTO mappers (never leak passwordHash)
│  │  ├─ services/                  # auth, presence, conversation, message, media,
│  │  │                             # call, story, notification, moderation, search
│  │  ├─ repositories/              # prisma queries only, no business rules
│  │  ├─ sockets/
│  │  │  ├─ index.ts                # io + redis adapter + auth handshake
│  │  │  ├─ chat.gateway.ts         # /chat namespace
│  │  │  ├─ presence.gateway.ts     # /presence namespace
│  │  │  ├─ signaling.gateway.ts    # /signaling namespace (WebRTC + LiveKit tokens)
│  │  │  └─ guards.ts               # per-event zod validation, membership checks
│  │  ├─ workers/                   # media.processor (ffmpeg, blurhash, virus scan),
│  │  │                             # story.expiry, message.expiry, push.sender
│  │  └─ tests/                     # vitest unit + supertest integration
│  └─ tsconfig.json
│
├─ apps/web/
│  ├─ index.html  vite.config.ts  tailwind.config.ts  postcss.config.js
│  ├─ public/                       # icons, manifest, logo.svg, sound pack (wav/mp3)
│  ├─ e2e/                          # playwright: send message, upload image, place call
│  └─ src/
│     ├─ main.tsx  App.tsx  router.tsx
│     ├─ styles/                    # tokens.css, base.css, utilities.css, grain.svg
│     ├─ lib/                       # api client, socket client, webrtc peer, recorder,
│     │                             # image compress, e2ee (libsodium), sound bus, offline queue
│     ├─ store/                     # zustand: auth, conversations, messages, calls, ui
│     ├─ hooks/                     # useMessages, useInfiniteMessages, useCall, usePresence…
│     ├─ components/
│     │  ├─ ui/                     # Button, Input, Avatar, Bubble, GemIcon, Panel,
│     │  │                          # Modal, Sheet, Toast, Tooltip, Switch, Skeleton
│     │  ├─ layout/                 # AppShell, Sidebar, GemDock, InfoPanel, MobileNav
│     │  ├─ chat/                   # MessageList, MessageItem, Composer, TypingEmbers,
│     │  │                          # ReplyBar, EmojiPicker, LinkPreviewCard, PinnedTray
│     │  ├─ media/                  # AttachmentGrid, Lightbox, VoiceBubble, Waveform,
│     │  │                          # UploadTray, ViewOnceShroud
│     │  ├─ calls/                  # IncomingPortal, CallStage, CallGrid, CallControls,
│     │  │                          # FloatingCall, CallHistoryRow
│     │  ├─ stories/                # StoryRail, StoryViewer, StoryComposer
│     │  ├─ effects/                # NebulaScene (r3f, lazy), StarField, TitanMonolith,
│     │  │                          # CursorAura, DustDissolve, GemIgnite, VoidWipe
│     │  └─ screens/                # Auth, Chats, Calls, Status, Media, Contacts,
│     │                             # Settings, Admin
│     ├─ sw.ts                      # service worker: offline shell + web push
│     └─ tests/                     # vitest + testing-library
│
└─ packages/shared/
   ├─ src/
   │  ├─ index.ts
   │  ├─ enums.ts                   # mirrors Prisma enums (single source in Zod)
   │  ├─ schemas/                   # auth, user, message, conversation, call, story, report
   │  ├─ events.ts                  # typed socket contracts (server↔client both import)
   │  ├─ constants.ts               # limits: 8 call participants, 100 MB video, 25 MB image…
   │  └─ format.ts                  # duration, bytes, last-seen, markdown-lite renderer
   └─ tsconfig.json
```

**Layering rule:** `routes → controllers → services → repositories`. Controllers never
touch Prisma; services never touch `req`/`res`; repositories never contain policy.
Sockets call the same services as REST so unread counts, receipts and last-message
pointers can never diverge.

---

## 4. Database schema

Canonical file: [`apps/server/prisma/schema.prisma`](../apps/server/prisma/schema.prisma).

### 4.1 Entity map

```
User ──1:1── UserSettings
 │ ├──1:N── Device ──1:N── Session
 │ ├──1:1── IdentityKey ──1:N── PreKey
 │ ├──1:N── KeyEnvelope ──1:N── Device        (per-device conversation key wraps, E2EE)
 │ ├──1:N── Contact (owner → contactUser)     unique(owner, contact)
 │ ├──1:N── Block   (blocker → blocked)       unique pair
 │ ├──1:N── Participant ──N:1── Conversation
 │ ├──1:N── Message ──1:N── Attachment, Reaction, MessageReceipt, MessageEdit
 │ ├──1:N── Call (initiator) ──1:N── CallParticipant
 │ ├──1:N── Story ──1:N── StoryView
 │ ├──1:N── Report (filed / received / handled)
 │ └──1:N── PushSubscription, Notification, ModerationAction
Conversation ──1:N── ConversationInvite, LinkPreview? (no: preview cached per URL)
Upload ──1:1── Attachment                (presigned PUT lifecycle → attach on send)
```

### 4.2 Key decisions

- **Message ordering.** `seq BIGSERIAL` global monotonic id _plus_ `@@index([conversationId, seq])`.
  Cursor pagination is `WHERE conversationId = ? AND seq < ? ORDER BY seq DESC LIMIT 30`,
  which is stable under concurrent writes and drives infinite scroll in both directions.
- **Idempotency.** `Message.clientId` (client UUID) is unique per conversation, so an
  offline-queue replay or a double socket emit creates exactly one row.
- **Delivery states.** `MessageReceipt` holds `deliveredAt` / `readAt` per recipient.
  Single service writes it; both REST and socket paths reuse it.
- **E2EE.** `IdentityKey` (X25519 + Ed25519 signed prekey) per user, `PreKey` one-time
  pool, and `KeyEnvelope` wrapping the conversation key per _device_. Server never sees
  plaintext conversation keys. `Message.encrypted` marks payloads stored as ciphertext.
- **"For me" vs "for everyone".** `Message.deletedForEveryone` + `deletedAt` scope the
  tombstone; per-user hides live in `MessageHide` (user, message) so a delete-for-me
  never affects other participants.
- **Disappearing messages.** `Conversation.disappearingSeconds` and `Message.expiresAt`;
  expiry worker hard-deletes attachments from the bucket.
- **Full-text search.** `Message.searchVector tsvector` (GENERATED column, migration SQL)
  with a GIN index, plus `pg_trgm` on `User.username`/`displayName` for contact search.
  Prisma marks it `Unsupported("tsvector")` and all writes go through raw SQL in the
  repository.
- **Calls.** `Call` is the room, `CallParticipant` is per-user state and duration.
  `sfuRoom` stores the LiveKit room for group calls; 1-to-1 stays P2P and leaves it null.
- **Retention.** `Upload` rows expire after 24h if never attached; orphans swept hourly.
- **Soft delete everywhere user-visible** (`deletedAt`), hard delete only via account
  deletion and the expiry worker.

---

## 5. API surface (REST)

All responses are `{ data }` or `{ error: { code, message, details? } }`. Auth is
`Authorization: Bearer <access>` with a rotating httpOnly refresh cookie.

```
POST   /v1/auth/register            POST /v1/auth/login        POST /v1/auth/refresh
POST   /v1/auth/logout              POST /v1/auth/verify-email POST /v1/auth/resend-verify
POST   /v1/auth/password/forgot     POST /v1/auth/password/reset
GET    /v1/auth/google              GET  /v1/auth/google/callback

GET    /v1/users/me                 PATCH /v1/users/me
GET    /v1/users/me/settings        PATCH /v1/users/me/settings
GET    /v1/users/me/sessions        DELETE /v1/users/me/sessions/:id
GET    /v1/users/:username          GET  /v1/users/search?q=
POST   /v1/users/me/keys            GET  /v1/users/:id/keys/bundle     (E2EE prekey bundle)

GET    /v1/contacts                 POST /v1/contacts          DELETE /v1/contacts/:id
POST   /v1/contacts/block           DELETE /v1/contacts/block/:userId
GET    /v1/contacts/qr              POST /v1/contacts/qr/resolve

GET    /v1/conversations            POST /v1/conversations
GET    /v1/conversations/:id        PATCH /v1/conversations/:id       DELETE /v1/conversations/:id
POST   /v1/conversations/:id/members          DELETE /v1/conversations/:id/members/:userId
PATCH  /v1/conversations/:id/members/:userId  POST /v1/conversations/:id/leave
POST   /v1/conversations/:id/invites          DELETE /v1/conversations/invites/:code
GET    /v1/conversations/invites/:code
POST   /v1/conversations/:id/read             POST /v1/conversations/:id/pin
POST   /v1/conversations/:id/mute

GET    /v1/conversations/:id/messages?before=&after=&limit=
POST   /v1/conversations/:id/messages
PATCH  /v1/messages/:id                       (edit)
DELETE /v1/messages/:id?scope=me|everyone
POST   /v1/messages/:id/reactions             DELETE /v1/messages/:id/reactions/:emoji
POST   /v1/messages/:id/forward               POST /v1/messages/:id/pin
GET    /v1/conversations/:id/pinned           GET /v1/messages/search?q=&conversationId=
POST   /v1/messages/:id/view                  (view-once: burn + returns media URL once)

POST   /v1/uploads/presign                    POST /v1/uploads/:id/complete
DELETE /v1/uploads/:id
GET    /v1/conversations/:id/media?kind=image|video|voice|file&cursor=&limit=
GET    /v1/media/gallery?kind=image|video|voice|file&q=&cursor=&limit=

GET    /v1/calls                              POST /v1/calls
GET    /v1/calls/:id                          POST /v1/calls/:id/token      (LiveKit, group)
POST   /v1/calls/:id/end                      POST /v1/calls/:id/participants/leave

GET    /v1/stories/feed                       POST /v1/stories
POST   /v1/stories/:id/view                   DELETE /v1/stories/:id
GET    /v1/stories/:id/viewers

POST   /v1/reports                            GET /v1/admin/reports
PATCH  /v1/admin/reports/:id                  POST /v1/admin/users/:id/ban
POST   /v1/admin/users/:id/unban              GET  /v1/admin/stats
GET    /v1/admin/audit

POST   /v1/push/subscribe                     DELETE /v1/push/subscribe
POST   /v1/push/test
GET    /v1/health  /v1/health/ready
```

**Limits:** auth 10/min/IP · message send 30/min/user · upload presign 20/min/user ·
call create 6/min/user · global 300/min/user (Redis token bucket, `Retry-After` set).

---

## 6. Socket.IO surface

Handshake: `auth: { token }` → verified once, `socket.data.userId` set. Every event
payload is parsed by a Zod schema from `packages/shared`; failures emit `error` and are
rate-limited per socket (token bucket in Redis).

### `/chat`

| Direction | Event                                           | Payload                                                                           |
| --------- | ----------------------------------------------- | --------------------------------------------------------------------------------- |
| C→S       | `conversation:join` / `conversation:leave`      | `{ conversationId }`                                                              |
| C→S       | `message:send`                                  | `{ conversationId, clientId, type, body, replyToId?, attachments[], encrypted? }` |
| S→C       | `message:new`                                   | full `MessageDTO` + `tempId` echo                                                 |
| S→C       | `message:ack`                                   | `{ clientId, messageId, seq, sentAt }`                                            |
| C→S       | `message:edit` / `message:delete`               | `{ messageId, body? , scope? }`                                                   |
| S→C       | `message:updated` / `message:deleted`           | `{ messageId, scope, patch? }`                                                    |
| C→S       | `message:delivered` / `message:read`            | `{ conversationId, messageIds[] }`                                                |
| S→C       | `receipt:update`                                | `{ conversationId, userId, messageId, state, at }`                                |
| C→S       | `typing:start` / `typing:stop`                  | `{ conversationId }`                                                              |
| S→C       | `typing`                                        | `{ conversationId, userId, until }`                                               |
| C→S       | `reaction:toggle`                               | `{ messageId, emoji }`                                                            |
| S→C       | `reaction:updated`                              | `{ messageId, reactions[] }`                                                      |
| C→S       | `message:pin`                                   | `{ messageId, pinned }`                                                           |
| S→C       | `conversation:updated`                          | `{ conversationId, patch }`                                                       |
| S→C       | `conversation:created`                          | `ConversationDTO`                                                                 |
| S→C       | `member:joined` / `member:left` / `member:role` | membership deltas                                                                 |
| S→C       | `story:new` / `story:expired`                   | `StoryDTO`                                                                        |

### `/presence`

| Direction | Event               | Payload                                                    |
| --------- | ------------------- | ---------------------------------------------------------- |
| C→S       | `presence:set`      | `{ status: ONLINE\|AWAY\|DND\|OFFLINE, manual?: boolean }` |
| S→C       | `presence:update`   | `{ userId, status, lastSeenAt }`                           |
| S→C       | `presence:snapshot` | `{ entries[] }` for the caller's contact graph             |
| S→C       | `presence:typing`   | multiplexed typing (mirrors `/chat`)                       |

Presence is Redis-backed with a 60s heartbeat TTL and a debounced Postgres
`lastSeenAt` write (max 1 write/user/30s).

### `/signaling`

| Direction | Event                                                     | Payload                                               |
| --------- | --------------------------------------------------------- | ----------------------------------------------------- |
| C→S       | `call:invite`                                             | `{ conversationId, kind: audio\|video, calleeIds[] }` |
| S→C       | `call:incoming`                                           | `{ callId, from, kind, conversationId, expiresAt }`   |
| C→S       | `call:accept` / `call:decline` / `call:end` / `call:busy` | `{ callId }`                                          |
| C→S       | `rtc:offer` / `rtc:answer` / `rtc:ice`                    | `{ callId, toUserId, sdp?/candidate }`                |
| S→C       | `rtc:signal`                                              | `{ callId, fromUserId, kind, sdp?/candidate }`        |
| C→S       | `call:media`                                              | `{ callId, muted?, cameraOn?, screenSharing? }`       |
| S→C       | `call:participant`                                        | `{ callId, participant, state }`                      |
| S→C       | `call:quality`                                            | `{ callId, userId, rtt, loss, level }`                |
| C→S       | `call:hand`                                               | `{ callId, raised }`                                  |
| S→C       | `call:ended`                                              | `{ callId, reason, durationSeconds }`                 |
| C→S       | `call:reaction`                                           | `{ callId, emoji }`                                   |
| C→S       | `call:reconnect`                                          | `{ callId }` → resumes ICE/state                      |

**Scaling:** `@socket.io/redis-adapter` with a dedicated pub/sub pair; all rooms are
`conv:{id}` / `call:{id}` so any node can broadcast. WebRTC ICE uses coturn
(`TURNS 5349`, short-lived HMAC credentials issued by `GET /v1/calls/:id`); group calls
use LiveKit with per-participant JWTs scoped to one room, max 8 publishers.

---

## 7. Roadmap & per-phase test checklists

| Phase                  | Deliverable                                                                               | "How to test"                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **1 Plan** ✅          | moodboard, structure, schema, tokens, API/socket contract                                 | `npm run prisma:validate`; review docs; confirm schema covers every Phase 3–6 feature                                         |
| **2 Design system** ✅ | Tailwind config, tokens.css, UI primitives, NebulaScene + fallbacks, GemDock, `/` gallery | `npm run dev` → gallery; toggle reduced motion + low power in the masthead                                                    |
| 3 Auth & messaging     | register/login/refresh, sockets, send/receive, receipts, typing, presence                 | two browsers, two accounts: message appears <150ms, states advance sending→read, refresh keeps session, offline queue replays |
| 4 Media                | presigned uploads, thumbs, lightbox, voice recorder, Dust Dissolve                        | drop PNG/MP4/voice clip; check thumbnail + blurhash, swipe/zoom lightbox, view-once burns after open                          |
| 5 Calls                | 1-to-1 WebRTC, group SFU, screen share, PiP, history                                      | two tabs → audio/video connects, mute/camera/screenshare, hang up writes duration; 8-client group room                        |
| 6 Extras               | stories, search, settings, push, admin                                                    | story expires in 24h (seeded clock), FTS returns hits, push test fires, admin bans a user                                     |
| 7 Hardening            | unit + integration + Playwright, security review, perf, deploy docs                       | `pnpm test`, `pnpm e2e`, Lighthouse desktop ≥90, `docker compose up` on clean machine                                         |

### Phase 7 exit criteria (agreed up front)

TypeScript strict with zero `any` in app code · all mutating routes validated by Zod ·
no secret in client bundle · uploads MIME-sniffed server-side · CSRF on cookie flows ·
rate limits proven by test · axe pass on chat + call screens · Lighthouse desktop ≥90.

---

## 8. Assumptions to confirm

1. **Group calls use LiveKit** (managed or self-hosted) rather than building an SFU.
   1-to-1 remains pure P2P WebRTC. Alternative: mediasoup if you want no third party.
2. **S3 target defaults to MinIO** locally and Cloudflare R2 in production (presigned
   PUT, no server proxying of bytes).
3. **Email** (verification, reset) uses a pluggable transport — console in dev, Resend/
   SES in production — so no provider is hard-coded this early.
4. **Stories** are visible to the author's accepted contacts by default, with a
   "close circle" flag.
5. **PWA push** is best-effort on iOS (16.4+ installed only); the in-app channel is
   always authoritative.

**Confirmed by the product owner (Phase 2 kickoff):** LiveKit for group calls, P2P
WebRTC for 1-to-1, MinIO locally / Cloudflare R2 in production with presigned uploads.

---

## 9. Phase log

### Phase 2 — Design system (done)

- **Dependencies** installed with npm workspaces (pnpm is not available in the build
  environment); `package-lock.json` is the lockfile of record.
- **Tokens** live in `apps/web/src/styles/tokens.css`; Tailwind mirrors them via
  `var()` references, so `.low-power` / `.reduce-motion` retune the product without a
  rebuild.
- **Primitives** in `apps/web/src/components/ui`: Button, Input, Avatar, Bubble, GemIcon,
  Panel, Modal — plus the fixed `GemDock`.
- **Atmosphere** in `apps/web/src/components/effects`: CSS nebula fallback, lazy
  react-three-fiber shader nebula, 360-point star field, original monolith vector art,
  cursor aura, film grain.
- **Search migration** `20260101000100_search_indexes` adds `pg_trgm`, the STORED
  generated `messages.searchVector` (excluding E2EE payloads), its GIN index, trigram
  indexes on usernames / display names / conversation titles, and the
  `voidlink_message_rank()` helper.
- **Verified:** `tsc --noEmit` clean, `vite build` clean (initial UI chunk 58 kB gzip;
  Three.js stays in a lazy chunk), gallery served from the Vite dev server.

### Phase 3 — Auth & messaging core (done)

- **Search drift fixed and proven.** PostgreSQL 19 applied both migrations; Prisma's
  diff went from “DROP the GIN index, DROP the trigram indexes, ALTER COLUMN … DROP DEFAULT”
  to **“This is an empty migration.”** The column is now trigger-maintained
  (`messages_search_vector_trg`) and the four search indexes are declared in
  `schema.prisma` with Prisma-canonical names, so no future migration undoes them.
  Verified by `scripts/verify-search.mjs`: insert, edit, E2EE exclusion, rank helper,
  all four indexes, `pg_trgm`.
- **Auth:** Argon2id hashing, 15-minute access JWTs, 30-day rotating refresh tokens
  stored only as SHA-256 digests in `Session`, reuse detection revoking the session
  family, httpOnly SameSite=Lax cookie scoped to `/v1/auth`, helmet/CORS/rate limits,
  Zod validation, unified error envelope.
- **Messaging:** REST + `/chat` socket share one service layer. Optimistic sends,
  socket ack reconciliation, `(conversationId, clientId)` idempotency, cursor pagination
  by `seq`, per-recipient `MessageReceipt` states, delivery/read fan-out, typing
  broadcasts, presence snapshots and online/offline transitions with persisted
  `lastSeenAt`, block enforcement on direct sends.
- **Realtime:** `/chat` and `/presence` namespaces with handshake auth, private
  `user:{id}` rooms and `conv:{id}` rooms; Redis adapter when `REDIS_URL` is set;
  token rotation on reconnect; in-process presence/send limits.
- **Client:** login/register with seeded demo accounts, conversation list, new-link
  search, chamfered bubbles with delivery ticks, typing embers, unread badges, offline
  queue in `localStorage` with replay, mobile single-column layout, themed placeholders
  for the four later chambers.
- **Verified:** 7/7 supertest integration tests (register, duplicate conflict, bad
  credentials, login, idempotent direct conversation, message send/dedupe/read,
  refresh rotation + reuse detection); 7/7 realtime socket checks (auth, presence,
  typing, delivery, read receipt, idempotency); `tsc` clean on shared, server and web;
  `vite build` clean; login and socket handshake work through the Vite proxy.
- **Local database:** no Docker/root in this environment, so `scripts/dev-db.mjs`
  runs a real PostgreSQL 19 via the dev-only `embedded-postgres` package on port 55432.
  Docker Compose remains the documented path for normal machines.

#### Phase 3 review — unread badges

A fresh-eyes pass found four ways a badge could drift: the increment ran in a
second `set` after the message was already rendered (a concurrent read or list
refresh could overwrite it), a replayed `message:new` counted again, a list fetch
started before an increment replaced it on completion (and a read racing the same
fetch could resurrect a count), and returning to a hidden tab never flushed the
open conversation. Fixed by extracting pure transitions to
`apps/web/src/lib/unread.ts`:

- increments are idempotent per message id (session-scoped dedupe set, capped);
  own messages and messages being read never increment;
- every local transition is appended to an epoch log; `loadConversations`
  snapshots the epoch before the request, treats the server as authoritative for
  everything before it, and replays later increments/reads on top;
- `markRead` writes 0 and the read event in the same transition as the badge;
- `visibilitychange` marks the open conversation read when the tab returns.

Covered by 11 Vitest cases in `apps/web/src/lib/unread.test.ts` (increment rules,
replay ordering, stale-server handling, 99+ formatting).

### Phase 4 — Media (presigned uploads, voice, view-once)

**Storage contract.** One S3 client serves MinIO, R2 and AWS. Presigning uses a separate
public endpoint (`S3_PUBLIC_ENDPOINT`) so upload URLs are signed for the host the browser
actually calls; everything else stays on the private endpoint. Uploads follow
presign → direct PUT → complete, and `Upload` rows are scoped to the creator. `complete`
heads the object, rejects size mismatches, then processes and writes an `Attachment` with
metadata; messages can only link attachments whose upload is READY, unclaimed and owned by
the sender.

**Processing.** Images are auto-rotated and capped at 2048 with sharp, re-encoded (which
drops EXIF/GPS), given a ≤480px JPEG thumbnail and a blurhash. GIFs pass through with a
first-frame thumbnail. Video is probed with ffprobe and a frame extracted at ~1s with
ffmpeg for the poster/blurhash. Voice duration is taken from the client or ffprobe; the
waveform peaks come from the recorder's AnalyserNode. FFmpeg absence degrades gracefully
(no video poster, no probed duration) instead of failing the upload.

**Delivery and view-once.** Media is private and served by the API through
`/v1/media/:id?variant=full|thumb&token=…`; the token is an HMAC over attachment id,
variant and expiry, and Range headers are forwarded for seeking. View-once attachments
are returned with `url: null`; `POST /v1/attachments/:id/view` marks `openedAt` atomically
(only the first caller wins) and returns a five-minute URL, after which the endpoint
answers `410 ATTACHMENT_VIEWED`.

**Client.** Canvas compression before upload, XHR progress, drag/drop/paste, staged
attachment tray, lightbox with zoom/download, waveform voice notes with seek and speed,
view-once shroud, and Dust Dissolve (120 canvas motes, reduced-motion fade).

**Verified.**

- `npm run media:verify -w @voidlink/server` — 12/12 checks against a real S3 API, real
  sharp and real FFmpeg: presign+PUT+complete, orientation applied, EXIF removed,
  2048 cap, ≤480 thumbnail, blurhash, attachment delivery to the recipient, cross-account
  reuse rejected, voice waveform/duration round-trip, video duration + frame thumbnail,
  view-once URL hidden then burned (410 on reopen), MIME/size/token rejections, upload
  ownership.
- Existing 7/7 supertest API tests, 7/7 realtime smoke, `tsc` clean (shared/server/web),
  `vite build` clean.
- Browser (432px mobile viewport, two isolated sessions where needed): uploaded a JPEG
  through the real presigned URL, sent it, loaded the signed media URL, opened/closed the
  lightbox, played a voice note, sent a view-once photo, opened and closed it (dust canvas
  sampled active, then gone), and confirmed the shroud flips to “opened once”. Media
  responses were 200/206 with no page errors.
- **Limits:** microphone capture could not be exercised in this headless browser (the
  recorder UI/permission path is implemented but untested with hardware; voice playback
  was verified with a real uploaded WAV). Dust Dissolve was verified by DOM presence and
  timings rather than a frame-perfect visual capture.

### Phase 5 — Calls (plan)

The data model (`Call`, `CallParticipant`, `CALL` message type, `sfuRoom`,
`ringExpiresAt`, `durationSeconds`) and the REST/socket contract in §5–6 already cover
this phase, so the work is service logic, signaling, client and tests rather than a
schema redesign. Target: P2P WebRTC for 1-to-1, LiveKit for groups, coturn for ICE.

**Config and dependencies.** Server takes `livekit-server-sdk`, web takes
`livekit-client`; native `RTCPeerConnection` handles 1-to-1 (no `simple-peer`). New env:
`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `TURN_URLS`,
`TURN_SHARED_SECRET`, `CALL_RING_TIMEOUT_SECONDS` (45), `CALL_DISCONNECT_GRACE_SECONDS`
(15). Group tokens and TURN credentials are only issued when configured; 1-to-1 falls
back to STUN-only in development. `docker-compose.yml` gains LiveKit and coturn with
the `TURNS 5349` mapping.

**Shared contract.** New `packages/shared/src/calls.ts` with `CallDTO` (participants,
media flags, hand, quality, `transport: 'P2P' | 'SFU'`, durations), `CallTokenDTO`,
`TurnCredentialsDTO` and `CallHistoryPage`; Zod schemas for create/action/RT
signal/media/reaction; the `/signaling` event types from §6 and `calls: 6` in
`RATE_LIMITS` with a `signaling` entry in `SOCKET_NAMESPACES`.

**Service and repository.** `calls.repo.ts` creates the call with its participants in
one transaction and assembles DTOs/history. `call.service.ts`:

- `create` checks participation, `whoCanCall` (DIRECT), blocks and one live call per
  conversation; derives `scope` from the conversation type, sets `sfuRoom = call:{id}`
  for groups only, and inserts a `CALL` message so the chat timeline and history agree;
- `accept`/`decline`/`end`/`leave` drive the `CallStatus`/`CallParticipantState`
  machine; ending writes `endedAt`, `endReason`, `durationSeconds` from `answeredAt`
  plus per-participant duration;
- `issueToken` returns a LiveKit JWT scoped to one room (identity = userId, 8-publisher
  cap) or coturn credentials: `username = <expiry>:<userId>`, `credential =
base64(HMAC-SHA1(TURN_SHARED_SECRET, username))`, 10-minute TTL;
- `sweepRingingCalls()` marks `MISSED`/`TIMEOUT` past `ringExpiresAt` on the existing
  interval pattern.

One migration, `calls_active_guard`: a partial unique index on `calls(conversationId)`
where `status IN ('RINGING','ACTIVE')`, so two simultaneous invites cannot both win.

**HTTP (`/v1/calls`, 6/min/user).** `GET /v1/calls` (history) · `POST /v1/calls` ·
`GET /v1/calls/:id` (state + TURN credentials) · `POST /v1/calls/:id/token` (group only)
· `POST /v1/calls/:id/end` · `POST /v1/calls/:id/participants/leave`. Controllers follow
`conversations.controller.ts`; participant-only, 404 for outsiders.

**`/signaling` namespace.** Handshake auth, then `call:{id}` membership joined only
after a participant check and `user:{id}` for incoming rings. `rtc:*` payloads are
relayed strictly to `user:{toUserId}` after verifying both users belong to the call —
never broadcast to the room. Media flags persist and fan out as `call:participant`;
`call:quality` is debounced to ≤1/5 s from client `getStats()`. Disconnect marks
`DISCONNECTED`, waits out the grace window, and ends the call when the last participant
is gone, emitting `call:ended` with the duration. Decline-while-ringing,
accept-after-timeout and busy are explicit transitions.

**Client.** `store/calls.ts` (zustand) for idle → incoming/outgoing → active → ended,
participants, local media state and device selection from `UserSettings`.
`lib/webrtc.ts` keeps one `RTCPeerConnection` per peer with perfect negotiation
(polite/impolite by id ordering), an ICE queue, `ontrack` streams and `replaceTrack`
for screen share, and stops every local track on cleanup. `lib/livekit.ts` connects
with the token endpoint and publishes mic/camera/screen. Components under
`components/calls/`: `IncomingPortal`, `CallStage`, `CallGrid`, `CallControls` (mute,
camera, screen share, hang up, PiP, devices), `CallTimer`, `CallQualityDot`; ringtone
follows the sound-pack setting; `documentPictureInPicture` with a pop-out fallback;
`CALL` messages render answered/missed/declined plus duration; the placeholder Calls
screen becomes history.

**Verification.** Planned checks, in the style of `media:verify`:

- `tests/calls.test.ts` (supertest): create/accept/end writes duration; outsider 404;
  blocked callee rejected; group token required and 1-to-1 token refused; TURN
  credential expiry/HMAC; two invites race → one conflict; ring-timeout sweep.
- `tests/signaling.test.ts` (socket.io-client): invite → incoming; offer/answer/ICE only
  reach the target; a third user is rejected; media state fans out; hang-up emits
  `call:ended`.
- `scripts/verify-calls.mjs` for the REST lifecycle and TURN credentials, wired into
  `npm run verify`.
- Browser: two tabs for 1-to-1 audio/video, mute, camera, screen share and hang-up
  duration; a group room with 8 clients (LiveKit local server) for the SFU path.

**Landing order.** (1) shared contract + config, (2) calls service/repo + REST + tests,
(3) `/signaling` relay + socket tests, (4) P2P web client, (5) group LiveKit + screen
share, (6) history/PiP/polish + `calls:verify`.

**Risks.** ICE through coturn in the dev environment (the browser needs a reachable
`TURNS` endpoint, and `TURNS` wants a real certificate or a self-signed exception);
reconnect/grace handling while single-node; and the partial-index guard only holds if
`end`/timeout always clear `RINGING`/`ACTIVE`.

### Phase 6 — Search (done)

**Shared contract.** `messageSearchQuerySchema` (`q`, `conversationId`, `cursor`,
`limit`), `MessageSearchHit` / `MessageSearchPage`, and `SEARCH_HIGHLIGHT`
(U+0001 / U+0002) in `packages/shared`. The endpoint is documented in
[API.md](API.md).

**Server.** `searchMessages` in `repositories/messages.repo.ts` runs
`to_tsquery('simple', …)` with lexeme prefixes against the GIN-indexed
`searchVector`, applying every exclusion in SQL: E2EE ciphertext, deleted for
everyone, soft-deleted, view-once, disappeared, conversations the caller left or
never joined, and per-user hides. `ts_headline` runs only on the page's rows and
marks matches with control characters instead of HTML. Hits are hydrated through
the normal `messageInclude`, so a hit is the same `MessageDTO` as the timeline.
Ordering is `voidlink_message_rank()` descending then `seq` descending, and the
cursor compares the `(rank, seq)` pair, so equal ranks neither skip nor repeat a
message. The service sanitises input to lexemes (no operator injection), rejects a
malformed cursor with 400, and returns an empty page when no word survives.

**Client.** `store/search.ts` (epoch-guarded requests, cursor paging, stale answers
discarded), `components/chat/SearchPanel.tsx` (debounced panel, channel / sender /
snippet rows with sentinel highlighting, optional “only this chat” filter), and the
jump path: `useSearchStore.jumpTo` → `useChatStore.focusMessage`, which loads
`before = seq + 1` and merges `after = seq` when the hit is outside the loaded
window, after which `MessageList` centres and briefly flashes the row. The thread
stays whole: `GET /v1/conversations/:id/messages` now pages in both directions
(`before` / `after`, mutually exclusive), and reaching the bottom of a jumped-to
range keeps fetching forwards until the latest message. A superseded jump, or a
hit deleted between indexing and the click, drops the request rather than leaving
a dangling focus.

**Verified.** A 10-check SQL proof against the local PostgreSQL (index use, every
filter, rank order, sentinel snippets, keyset paging); 7 server integration tests
for the filters, ordering, snippets and the rank+seq cursor; full server suite 8
files / 59 tests; 13 web store tests plus 4 jsdom tests for the panel and the
flash; `tsc` clean on shared, server and web. **Browser:** the three message specs
(8 tests) ran in real Chromium against the embedded PostgreSQL on a fresh
`npm ci` — the panel opens, a query returns hits, clicking one jumps to it and
centres it (before and after the flash clears), the jumped window stays bounded
and keeps paging forwards, alongside the long-thread window and its spacer, the
jump pill, the restored reading position and a phone-sized viewport. The snippet
highlight is asserted in the browser as well as in jsdom: the hit's `<mark>`
elements carry the matched words and no raw sentinel character reaches the DOM. The
LiveKit-dependent group-call specs remain outside this suite.

### Phase 6a — Settings (done)

**Contract.** `packages/shared/src/settings.ts`: `updateSettingsSchema` (every
`UserSettings` field, optional, with `themeIntensity` 0.6–1.4, `masterVolume` 0–1
and the sound-pack enum), `updateProfileSchema` (display name, avatar URL),
`UserSettingsDTO` and `SessionDTO`.

**Server.** `repositories/settings.repo.ts` + `services/settings.service.ts` behind
`GET/PATCH /v1/users/me/settings`, `PATCH /v1/users/me`,
`GET /v1/users/me/sessions` and `DELETE /v1/users/me/sessions/:id` (scoped by user,
so one account cannot sign another account's devices out; the list marks the
session that asked, using the refresh cookie or an `x-refresh-token` header for
the browser suite). Privacy is enforced where the data leaves:
`conversationService.read` stores the read position but emits no `receipt:update`
when `readReceipts` is off, and the presence snapshot and its broadcasts drop
`lastSeenAt` for accounts with `lastSeenVisible` off. `whoCanCall` was already
refused for `NOBODY` in `call.service.create`.

**Client.** `store/settings.ts` (optimistic patches, appearance applied through
`useUiStore.setFlags`), `screens/SettingsScreen.tsx` (profile, privacy,
notifications, appearance, devices) replacing the placeholder for the settings
gem, and `useAuthStore.refreshUser` so a renamed account shows up at once.

**Verified.** 6 server tests over the real app, database and chat sockets: defaults
and a persisted patch, out-of-range values rejected with 400, profile visible in
`/v1/auth/me`, session list and remote sign-out, no `receipt:update` while
receipts are off (and one when they are back on), and a hidden last-seen time.
`tsc` clean on shared, server and web.

**Not done in this pass** (see [KNOWN-GAPS.md](KNOWN-GAPS.md)): the avatar in
Settings is a URL field, not an uploader; the theme intensity slider is stored but
does not yet scale the CSS glow.

### Phase 6b — Stories (done)

**Contract.** `packages/shared/src/stories.ts`: `createStorySchema` (kind, upload,
caption, visibility, duration, backdrop), `StoryDTO`, `StoryGroupDTO`,
`StoryFeedDTO`, `StoryViewsDTO` and the 24-hour `STORY_TTL_MS`. The `/chat`
namespace gained `story:new` and `story:expired`.

**Server.** `repositories/stories.repo.ts` +
`services/story.service.ts` behind `GET/POST /v1/stories`,
`POST /v1/stories/:id/view` and `GET /v1/stories/:id/views`. A photo or video
story takes a completed presigned upload; the story keeps the attachment's
objects. The feed is grouped by author and filtered on the server: an author's
contacts see `CONTACTS`, favourite contacts also see `CLOSE_CIRCLE`, and
`ONLY_ME` stays with the author. Blocks hide stories in both directions. A view
is one row per viewer, so repeated looks do not inflate the count, and only the
author learns the number or the names. Story media is signed with the story id:
`resolveMedia` now falls back from an attachment to a story and refuses it after
`expiresAt`, so a story stops loading at the fuse even before the sweep runs.
`services/story-lifecycle.service.ts` deletes the media first and writes the
tombstone only after every object is gone; a failure is retried next pass. The
sweep is scheduled at boot (`STORY_SWEEP_*`).

**Client.** `store/stories.ts`, a status screen replacing the placeholder
(`screens/StatusScreen.tsx`), a full-screen viewer with a progress bar per story,
tap-left/right and tap-to-advance, and the author's view list
(`components/stories/StoryViewer.tsx`), plus a composer for text, photo and video
with visibility and backdrop (`components/stories/StoryComposer.tsx`). The
`Avatar` gained a story ring: bright for unseen, dim once seen. Socket pushes keep
the feed current across tabs.

**Verified.** 4 server tests over the real app, database and object storage: a
photo story reaches a contact and not a stranger (and its signed URL serves the
object), a view counts once and lists the viewer for the author only
(403 otherwise), close-circle and only-me filtering, and expiry — the sweep
removes both objects, the row is tombstoned, the feed drops it, the media URL
returns 404 and a second pass claims nothing. `tsc` clean on shared, server and
web.

**Not done in this pass** (see [KNOWN-GAPS.md](KNOWN-GAPS.md)): close circle is
the contact's favourite flag; there is no separate replies sheet or reactions
from the story viewer yet.

### Phase 6d — Contacts, blocks and reports (done)

**Contract.** `packages/shared/src/contacts.ts`: `addContactSchema`,
`updateContactSchema`, `blockUserSchema`, `reportUserSchema`, `ContactDTO`,
`BlockedUserDTO` and `ReportDTO`.

**Server.** `repositories/contacts.repo.ts` +
`services/contacts.service.ts` behind `/v1/contacts` (list, add, update, remove),
`/v1/contacts/blocked`, `/v1/contacts/blocks` and `/v1/contacts/reports`. A
contact is a favourite flag plus an alias on the existing `Contact` row; removing
it sets `deletedAt`, so adding the account again revives the row instead of
colliding on the unique key. Blocks list in both directions, hide the contact,
hide stories both ways (the 6b feed already did this) and stop direct messages
and calls. Reports store an `OPEN` row for the moderation queue and never tell
the reported account. The recipient's `whoCanMessage` setting is now enforced at
send time: `CONTACTS` requires the sender to be in the recipient's list and
`NOBODY` refuses the message.

**Client.** `store/contacts.ts` and `screens/ContactsScreen.tsx` replace the
contacts placeholder: account search to add people, a contact list with a
close-circle toggle, remove, block and a report sheet, and a blocked list with
unblock. The store resets with the rest of the session.

**Verified.** 4 server tests over the real app and database: add, favourite,
remove and revive; block hides the contact, refuses a direct message and
restores both after unblock; a report is stored as `OPEN` and listed for the
reporter only; and `whoCanMessage` refuses a stranger, admits a contact, then
refuses everyone under `NOBODY`. `tsc` clean on shared, server and web.

**Not done in this pass** (see [KNOWN-GAPS.md](KNOWN-GAPS.md)): no contact
requests or acceptance (adding is immediate), no QR or invite link, and the
report queue has no moderator screen yet.

### Phase 6c — Push notifications (mentions and missed calls landed)

**Contract.** `packages/shared/src/push.ts`: `pushSubscribeSchema` (https
endpoint, `p256dh`/`auth` keys, optional user agent), `pushUnsubscribeSchema`,
`PushSubscriptionDTO`, `PushKeyDTO`, `PushTestResultDTO` and `PushPayload` (title,
body, url, tag).

**Server.** `repositories/push.repo.ts` + `services/push.service.ts` behind
`GET /v1/push/key` (public), `GET /v1/push/subscriptions`,
`POST /v1/push/subscribe`, `DELETE /v1/push/subscribe` and `POST /v1/push/test`,
mounted with the other authenticated routes. Delivery uses `web-push` with
`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`; without the key pair
the routes still work but report `enabled: false` and send nothing. One row per
endpoint, so a browser profile that signs in as another account re-points its
subscription instead of leaking the previous account's notifications. A send
that the push service answers with `404`/`410` deletes the row; any other failure
only raises `failureCount`. `sendToUser` obeys `UserSettings.pushEnabled` and is
ready for message delivery.

**Verified.** 5 server tests over the real app and database: the public key route
reports the switch, a subscription is stored once and moved to the newest
account, an http endpoint and a partial key pair are refused, a session is
required, unsubscribe touches only the caller's row and is idempotent, and the
test route answers `enabled: false` without VAPID keys. `tsc` clean on shared,
server and web.

**Web client.** `apps/web/public/sw.js` is a plain, unbuilt service worker with a
`push` handler (JSON or plain text payload, `title`, `body`, `url`, `tag`) and a
`notificationclick` handler that focuses an open tab or opens one. `main.tsx`
registers it at boot. `lib/push.ts` holds `pushSupported`, registration, the
base64-to-bytes conversion for the VAPID key and `subscribeToPush`, which reuses
the device subscription and replaces one made under another server key.
`store/push.ts` tracks `unsupported`, `unconfigured`, `off`, `on` and `denied`:
the Settings "Push on this device" block asks the server for the key first and
never prompts when delivery is off. Turning on asks for permission, subscribes,
and posts the endpoint and keys; turning off deletes the server row first and
then drops the device subscription; "Send test" posts `/v1/push/test` and reports
the device count.

**Verified.** 7 web store tests with a stubbed browser: no worker means
`unsupported`, no server keys means `unconfigured` and no prompt, `denied` stops
the subscribe, an existing subscription reads as `on`, enabling posts the endpoint
and keys, disabling deletes the row before unsubscribing, and the test button
reports the sent count. In the real cloud browser as `ashka`, with VAPID keys in
the dev API: the worker registered and activated, Notifications showed "Turn on
push", the permission prompt was granted, `POST /v1/push/subscribe` answered
`201`, "Send test" answered "Sent to 1 device.", and "Turn off" dropped both the
device subscription and the server row (table count `0`). A push delivered to the
worker through the DevTools protocol with a JSON payload showed the expected
title, body, tag and url. No notification appeared from the real FCM send, and
the notification click was not tried.

**Message delivery.** `services/message-push.service.ts` runs after a message is
stored and emitted, and only for a send that was not a duplicate. It asks the
chat namespace which recipient accounts hold a socket on any instance, then
pushes only the offline ones: the title is the sender's display name, the body is
the text (cut at 140 characters) or the kind of attachment, `url` is `/` and the
tag is the conversation, so a thread replaces its own older notification. An
encrypted or view-once message keeps its content off the lock screen, a call log
message is left to the missed-call path, and an account with `pushEnabled` off is
counted and skipped without a delivery attempt. A failing push is logged and
never fails the send.

**Verified.** 3 server tests over the real app, database and settings rows, with
the push sender replaced: a new message pushes once to the offline recipient with
the expected title, body, tag and switch bypass, a retried client id pushes
nothing the second time, and a recipient who muted push is never called.
`tsc` clean on server.

**Sign-out.** `store/push.ts` has `detach`, which removes this browser's
subscription on the server and then in the browser, and never throws. The push
reset already ran on sign-out but left both behind, so the old account kept
sending to a device it no longer owned. `auth.logout` now awaits `detach` first,
because the server row needs the session token, then posts `/v1/auth/logout`.

**Verified.** 2 web store tests with a stubbed browser: `detach` deletes the
endpoint on the server, unsubscribes the device and clears the store, and a
failed server delete still unsubscribes the device and lets sign-out finish.
`tsc` clean on web.

**Mentions.** `lib/mentions.ts` reads `@username` from the text of a message
(letters, numbers and underscore, 3 to 32 characters, the same rule the sign-up
schema uses). `message-push.service.ts` resolves the names against the people in
that conversation only, so a stray name can never alert a stranger, and skips
encrypted and view-once bodies because the server cannot read them. A mentioned
account gets one push even when its tab is open, with the body
`Mentioned you: <preview>`; an offline account that is not mentioned gets the
plain message push as before. The mention text stays unchanged in the chat.

**Missed calls.** `notification.service.recordCallNotifications` already builds
the missed-call rows; it now calls `pushMissedCall` for an outcome of `MISSED`.
The callees with no open tab get the caller's display name as the title,
`Missed call` or `Missed video call` as the body, and the tag `call:<callId>` so
a missed-call notice and the chat push do not replace each other. A `DECLINED`
refusal does not push. A push failure is logged and the call close still
succeeds.

**Verified.** 4 new server tests in `tests/message-push.test.ts`, over the real
app, database and conversations, with the push sender and the socket lookup
replaced: a mention of an open-tab account pushes once with the mention body
while an ordinary message to that account pushes nothing, a mention of a name
outside the conversation pushes nothing, a caller who ends a ringing call pushes
`Missed call` to the offline callee with the call tag, and a callee with an open
tab gets no missed-call push. The file now holds 7 tests and all pass; `tsc`
clean on server.

**Mention picker and highlight.** `apps/web/src/lib/mentions.ts` holds the web side of the
same `@name` rule the server reads: the split for display, the word at the caret
and the people to suggest. `Composer.tsx` watches the word at the caret: an `@` at the start of
the text or after a space opens a list of the other people in the conversation,
filtered by username and then display name. Arrow keys move, Enter or Tab picks,
Escape closes. A choice writes `@username ` and puts the caret after it, and the
sent text is unchanged, so the server parses it exactly as before. The dropdown
renders above the input inside the composer, so it never covers the thread.

`MessageText.tsx` splits a message body into plain and mention runs and draws a
mention in gold. It builds text nodes, never HTML, so a body cannot inject
markup. An e-mail such as `me@voidlink.app` stays plain because a mention has to
start a word.

**Verified.** 3 web unit tests on the helpers: a body splits into plain and
mention runs, an e-mail and a too-short name stay plain, the query at the caret
is found (and not inside an e-mail or after a space), and people are offered by
username prefix first, then display name. `tsc` clean on web. In the real cloud
browser as `ashka`, in the group chat: typing `@` opened a list with Rune Kael
and Sable Orr, `@ru` narrowed it to Rune Kael, Enter wrote `@rune `, and the
sent message showed `@rune` in the mention colour. The first run found a bug: a
caret set on the next frame could eat the first typed character, so the caret is
now placed in the same step.

**Quiet hours.** `lib/quiet-hours.ts` reads the two `HH:MM` settings and
answers whether a moment falls inside them. Both ends are on the server clock
in UTC, because no account stores a time zone; the start is inside and the end
is not, and a start later than the end crosses midnight. `push.repo.deliveryState`
reads the push switch and the window in one query and answers `allowed`,
`muted` or `quiet`. Message, mention and missed-call pushes all go through
`deliver`, so all three respect the window. A push inside it is counted as
`quiet` and skipped, not queued: a message read hours later says nothing
useful, and there is no scheduler in this pass. The test button still sends,
because that is the user asking for it now.

**Verified.** 3 unit tests on the window: inside one day, across midnight, and
the end excluded; a missing, equal or malformed pair means no quiet hours.
2 server tests over the real app, database and settings row, with the push sender
replaced: a recipient whose window covers now gets no push, and a recipient
whose window lies two hours ahead still gets one. `tsc` clean on server.

**Quiet-hours control.** Settings → Notifications has a "Quiet hours" switch.
Turning it on writes `22:00`–`07:00`; the switch expands into a `From` and a `To`
time input, and turning it off clears both ends. Every save sends the device's
IANA zone, so the window is read on the person's own clock. If the saved zone no
longer matches the device, a "Use this device's time zone" line appears.

**Server.** `user_settings.timeZone` is a new nullable column (migration
`20260101000700_settings_time_zone`). `updateSettingsSchema` takes
`dndStartsAt`, `dndEndsAt` and `timeZone`, each nullable, with `HH:MM` and a
known IANA name enforced before the row is written. `lib/quiet-hours.ts` now
reads the clock through a cached `Intl.DateTimeFormat` for the account's zone
and falls back to UTC when the zone is missing or unknown;
`push.repo.deliveryState` selects the zone with the window.

**Verified.** 1 new unit test group on the zone: a 07:00–09:00 window is quiet at
22:30 UTC in Tokyo but not in UTC, 00:30 UTC is already past its end, a
half-hour zone keeps its offset, and an unknown zone falls back to UTC. The two
server delivery tests now set their window on `Pacific/Kiritimati`. 1 new
settings test: the window and zone are stored and read back, `25:00` and
`Mars/Olympus` are refused with `400`, and `null` clears both ends. `tsc` clean
on shared, server and web. In the real cloud browser as `ashka`: turning the
switch on showed 22:00 and 07:00, an edit to 23:30 and 06:30 saved, and the row
held `23:30`, `06:30` and `America/New_York`.

**Zone follows the device.** The shell loads the settings, then calls
`syncTimeZone`. `lib/deviceZone.ts` reads the browser's IANA zone and
`zoneSyncPatch` answers a `{ timeZone }` patch only when a window is set and the
saved zone differs, so the two times never travel with it. The patch is sent on
shell start and again when the tab gets focus or becomes visible, which covers
a trip with the app still open. A failed write is silent and is retried on the
next focus; it does not put an error line in Settings. The "Use this device's
time zone" line is gone, because no press is needed now.

**Verified.** 5 web unit tests on the patch helper: a changed zone writes, the
patch holds only the zone and the saved times stay, a missing saved zone writes,
a matching zone and a device without quiet hours write nothing. 3 store tests
then check the real store over a mocked API: the new zone is saved without the
window, a matching zone makes no request, and a failed write keeps the saved
settings and leaves the error line empty. 1 new server test sends a zone-only
patch over the real app and database and checks that `22:00`-`07:00` stays
saved with the new zone. `npm run verify` passed all ten checks.

**Unblock shows the contact again.** The server keeps the contact row while a
block is in place and only hides it from `list`, so the client had no row to put
back. `store/contacts.ts` now reads both lists again after
`DELETE /v1/contacts/blocks/:userId` succeeds. The account that was a contact
before the block comes back in the same step, and an account that was never a
contact stays out, because the server still decides what the lists hold.

**Verified.** 2 web store tests over a mocked API: an account that was a contact
returns to the list and leaves the blocked list, and an account that was never a
contact stays out. In the real cloud browser as `ashka`: added `rune`, blocked
it (Contacts 0, Blocked 1), then pressed Unblock and both panels changed to
Contacts 1 and Blocked 0 without a reload. `npm run verify` passed all ten
checks.

**The zone follows the device while the app is open, and on a push when it is
closed.** A page gets no timer and no network event once the tab or the browser
is closed, so the beat covers what a focus event cannot: a tab left open in the
background, an installed app, a laptop that travels while it stays on, and the
network coming back after an offline stretch. `lib/zoneHeartbeat.ts` calls the
existing sync every fifteen minutes and on the `online` event, and the shell
stops the beat when it unmounts. The sync still writes only when the saved zone
differs, so a beat with nothing to say costs one read of the device zone.

For a closed app, every push now carries `report: { subscriptionId, token }` in
its payload. `lib/push-zone-token.ts` derives the token from the server secret
and the subscription id, so no column is added and a token cannot name another
device. The service worker reads `Intl.DateTimeFormat().resolvedOptions().timeZone`
when a push wakes it and posts it to `POST /v1/push/zone`; the route has no
session, checks the token in constant time, and moves `user_settings.timeZone`
only when a window is saved. A failed report never delays or breaks the
notification.

**Verified.** 3 web unit tests on the beat: it checks every fifteen minutes and
stops on cleanup, it checks as soon as the network comes back and stops listening
after cleanup, and it keeps a shorter interval handed in for a test. 4 server
tests over the real app and database: a signed report moves the zone and keeps
`22:00`-`07:00`, the same zone again writes nothing, a token for another
subscription and an empty token do not match, an unsigned report is refused with
`403`, an unknown device with `404` and `Mars/Olympus` with `400`, and a report
for an account with no window leaves the zone alone. `npm run verify` passed all
ten checks.

**Verified again.** 1 more server test replaces the push sender with a spy and
runs `sendToSubscriptions` with two devices. Each body keeps the title, body and
tag, and carries `report` with that subscription's own id and its signed token;
the two tokens differ, so one device's token cannot name the other.
**One quiet-hours zone per device.** `push_subscriptions.timeZone` is a new
nullable column (migration `20260101000800_push_subscription_zone`). A zone
report now writes that device's row instead of `user_settings.timeZone`, so a
laptop left in Berlin can no longer move a phone's window. The account zone
stays and is the fallback for a device that never reported one.
`push.repo.deliveryPlan` reads the switch once, then checks each subscription's
own window on `subscription.timeZone ?? settings.timeZone`, and answers the
devices that may be pushed plus how many are quiet. Message, mention and
missed-call delivery send to those rows, so one quiet device no longer silences
the others. An open app reports through `PATCH /v1/push/zone` with its session
and its own endpoint; the closed-app route keeps the signed token. The Settings
zone sync now writes both the account fallback and this device's row.

**Verified.** 6 server tests over the real app and database: a signed report
moves one device and keeps `22:00`-`07:00` and the account zone, the same zone
again writes nothing, the session route moves only that endpoint and answers
`404` for another endpoint, the token checks still hold, an unsigned report is
`403`, an unknown device `404` and `Mars/Olympus` `400`, and a report with no
window leaves the device zone alone. 2 delivery checks at 02:00 UTC with a
`22:00`-`07:00` window: the New York device is pushed while the Berlin fallback
device is quiet, and both are pushed once both report New York. The 10
message-push tests now work on device rows, including one where the account
fallback says quiet but the device's own zone does not. 4 web store tests add
one for the second write to `/v1/push/zone` with the device endpoint.
`npm run verify` passed all ten checks.
**A notification click opens its conversation.** Every message, mention and
missed-call push now carries `url: /?conversation=<id>` instead of `/`. The
service worker already navigated to the payload URL, so only the app had to
read it: `lib/deepLink.ts` takes the id out of the query with a plain-id check,
and the shell opens that thread once on start, switches to the chats tab, and
removes the parameter with `history.replaceState` so a reload does not replay a
link the person already used. A link that names nothing usable leaves the app
on the home screen.

**Verified.** 3 new web tests on the deep link: a plain id, an id among other
parameters and a query without its `?` are read; a missing, blank, over-long,
path-like or spaced id is refused; and the cleaned query drops only the deep
link and keeps the rest. The 10 message-push tests now expect the conversation
URL for a message, a mention and a missed call. `npm run verify` passed all ten
checks.
**A stale or foreign link falls back to the conversation list.** The link
selected its thread at once, so an id the account is not in kept the list hidden
behind a thread that would never load, and a phone showed a blank chats screen.
`lib/deepLink.ts` now has `watchConversationLink`: it waits while the list loads,
and once the list has settled without the id it closes the thread once, then
stops listening. It watches the store directly, so the shell does not re-render
on every conversation change.

**Verified.** 5 new web tests on the link: the watch waits, closes once for a
missing thread, stays quiet for a thread the list holds, answers at once when the
list has already settled, and stops after the answer. `npm run verify` passed all
ten checks.

**Known, not fixed here.** A cold load of a link to a thread the account *is* in
can crash with `Maximum update depth exceeded` in `MessageList`: its selectors
return a fresh `[]` on every read, so its layout pass keeps setting state. This
was found while checking the fallback and is left for its own change.

**A cold-load link no longer crashes the message list.** The two selectors that
read a thread's rows and typing names returned a fresh `[]` when the store had
nothing for that thread. A notification link opens a thread before its rows
arrive, so every store change gave the layout pass a new array, the pass set
state again, and React stopped with `Maximum update depth exceeded`. The module
now holds one shared empty array for each, so an empty read is the same value
every time and the pass settles.

**Verified.** A new web test opens a thread with no stored rows and sends five
unrelated store changes through it. It passed with the fix and failed with
`Maximum update depth exceeded` when the two `?? []` fallbacks were put back.
`npm run verify` passed all ten checks.

**The rest of the screens and stores are checked for the same shape.** Every
store selector in `apps/web/src` reads a value the store owns or an
`undefined`/`null`; none builds an array or object. The one place that did was
the message list, and it is fixed above. A scan test keeps the shape out:
`store/selectorStability.test.ts` reads every non-test source file and takes
every `use…(callback)` call that has one parameter, in any shape: an arrow with
or without parentheses, with a type note, or a `function` callback; a single
statement or a `{ return … }` block. It uses the real parameter name (`state`,
`s`, `store`), and it fails on `?? []`, `?? {}`, a derived array (`.filter`,
`.map`, `.slice`, `.sort`, `.concat`, `.flat` on the state parameter) or a new
collection (`Object.values`, `new Set` and the like). One test feeds it sample
selectors in those shapes and checks that each one is flagged, and that stable
selectors are not. It passed over 100 selectors in the current tree, and it
failed on `components/chat/MessageList.tsx` when the two `?? []` fallbacks were
put back, with and without a type cast. It also failed on a probe file with
`(s) => s.messages['x'] ?? []`. A selector that is defined apart and passed by
name (`const pick = (s) => s.x ?? []` then `useStore(pick)`, or a `function`
declaration, or a selector wrapped in `useCallback`) is read too: the scan
collects the callbacks bound to a name in the same file and follows the name
given to the hook. It failed on a probe file with `const pick = (s: any) =>
s.messages['x'] ?? []; useChatStore(pick)`. Imported selectors are followed too:
the scan reads the `import` lines of a file, finds the module it points to, and
looks up the exported name there. It handles a named import (also with `as`), a
default export, a namespace member (`ns.pick`), `export { … }`, re-exports and
`export * from`. A test writes sample files that import a selector and checks
that each one is flagged, and that an imported safe selector is not. It failed
on a probe file that imported `pickX` from another file and passed it to
`useChatStore`. A selector imported through a package name or a path alias is
not resolved; the app uses relative imports, so this does not apply today.
`npm run verify` passed all ten checks.

**Push proof checklist added (Step 0).** Push is still unproven: the push
service accepted a test once, but no notification showed in Chrome.
`docs/DEPLOYMENT.md` now starts with a manual HTTPS checklist (VAPID setup,
service worker state, test push, closed-tab message, click to the thread,
mention, missed call, quiet hours, sign-out cleanup). Real proof comes in
Phase 7 over Tailscale HTTPS. No push feature changed; no check ran for a doc
change. The README status block is trimmed to four lines.

**Admin moderation dashboard (6e).** A new `feat/admin-moderation` branch adds
admin-only routes under `/v1/admin` (reports queue by status, dismiss, warn,
ban, user lookup, stats). `requireRole` now answers 403 instead of 401 for a
low role. Dismiss and warn close the report and write a `ModerationAction`;
warn also writes a `SYSTEM` notification. Ban sets `bannedAt`/`banReason`,
writes the action, revokes all sessions and removes all push subscriptions;
sign-in already refuses a banned account. Admins cannot be banned, closed
reports return 409. The seed makes `rune` an admin and refuses to run in
production without `SEED_ALLOW_PRODUCTION=true`. The new `AdminScreen` shows
stats cards, the queue with confirm modal, and user lookup; the dock shows the
Admin gem only when the signed-in user has role `ADMIN` (`role` added to the
auth user DTO). Server tests cover 403/401, queue preview, warn/dismiss/ban
side effects, lookup and stats; web tests cover queue render and action, empty
state, error state and lookup. `npm run verify` passed all checks.

**Reply (6f.1).** The `feat/reply` branch uses the existing `replyToId` column.
`MessageDTO` now carries `replyTo`: a quoted preview with the original's id,
sequence, author, type, body and a `deleted` flag. A deleted original keeps its
author and shows `deleted: true`; a deleted reply drops its preview. The server
still refuses a target from another conversation with 404. In the web client a
muted `Reply` action sits next to delete, the composer shows a reply bar with
cancel, and the quote in a bubble is a button that jumps to the original through
the existing focus path (loading its page if it fell out of the window). The
reply target travels with offline queue items and retries. Server tests cover
stored preview, fetched page, cross-conversation refusal, deleted original and
deleted reply; web tests cover quote jump, reply bar cancel and send payload.
`npm run verify` passed all checks.

**Step 0 run-through.** Walked the app in a local browser (two seeded accounts
in two Chromium profiles, embedded PostgreSQL and S3). One break: a Chrome
voice note upload was refused with "Unsupported voice type:
audio/webm;codecs=opus" because the server compared the full MIME string.
Fixed on `fix/voice-note-mime`: uploads now validate and store the base type,
with `media-mime.test.ts`. 1:1 media, screen share and PiP could not connect
in this VM (Chromium gathered no ICE candidates); group calls need LiveKit.
Results and leftovers are in `docs/KNOWN-GAPS.md` under "Run-through".

**Forward (6f.5).** The `feat/forward` branch uses the existing
`Message.forwardedFromId` column; no migration. `MessageDTO` gains
`forwarded: boolean` (false on tombstones) without sending the source id or
author. REST: `POST /v1/messages/:id/forward { conversationIds }` (1 to 10
unique chats) returns `{ messages }`, one copy per target. Socket: C→S
`message:forward` with an ack `{ ok, messages?, error? }`; S→C reuses
`message:new` in each target room. Copies keep the body, type and attachments
(new attachment rows on the same stored file) and drop replies, reactions,
receipts, edits and pins. Only plain message types can be forwarded; the caller
must be in the source and every target chat. Tombstone, view-once, encrypted,
bad type and a bad list give 400; hidden/missing/foreign source gives 404; a
non-member target, a blocked direct chat or a closed privacy setting gives 403.
Web: a `Forward` action opens a "Forward to" dialog with checkboxes for the
other chats; on success it closes and shows a short note; on failure the error
stays in the dialog with the selection. A forwarded bubble shows "Forwarded".
Server tests cover direct and group copies, stored link, attachment copies,
dropped reply and reaction, bad sources, bad list, outsider, non-member, block
and socket ack/broadcast; web tests cover action visibility, the label, dialog
selection and cancel, REST submit and error. `npm run verify` passed all checks.

**Edit (6f.4).** The `feat/edit` branch uses the existing `Message.editedAt`
column and the `MessageEdit` table (`previousBody`, `editorId`); no migration.
REST: `PATCH /v1/messages/:id { body }` returns `{ message }` (full
`MessageDTO`). Socket: C→S `message:edit` with `{ messageId, body }` and an ack
`{ ok, message?, error? }`; S→C reuses `message:update` to the conversation room.
Only the sender can edit, only plain `TEXT` messages that are not deleted and
not encrypted. Non-owner gets 403; non-member and missing id get 404; tombstone,
media, encrypted and blank body get 400; blocked direct chats get 403. Each edit
saves a history row with the old body and sets `editedAt`. Web: an `Edit`
action on own plain text messages loads the text into the composer with an
"Editing message" bar and `Cancel`; the bubble shows "(edited)". The store
sends REST, applies the returned message through `applyMessageUpdate`, and on
failure shows the error under the bubble and keeps the draft and editor open.
Server tests cover edit with history and fetched page, other member, outsider,
tombstone, media, encrypted, blank body, block and socket ack/broadcast; web
tests cover the action visibility, editor and cancel, submit with `(edited)`
and the error case. `npm run verify` passed all checks.

**Hosting (Phase 7).** The `feat/hosting` branch adds the production stack:
`docker/server.Dockerfile` (Node 22 + ffmpeg, runs migrations then the API),
`docker/web.Dockerfile` (Vite build behind nginx with SPA fallback and `/v1`,
`/socket.io` proxy), `docker-compose.prod.yml` (Postgres, Redis, MinIO, API,
web, coturn, LiveKit), `scripts/generate-secrets.mjs` (writes `.env.production`,
coturn and LiveKit configs with generated secrets and VAPID keys),
`scripts/tailscale-serve.sh` (tailnet-only HTTPS on 443 and MinIO on 9443;
refuses Funnel), `scripts/prod-compose.sh`, `scripts/backup.sh`,
`scripts/restore.sh`, `src` CLI `admin:first` to promote the first admin, and
`scripts/real-device-test.mjs` (Node 22 fetch/WebSocket smoke test plus manual
checklist). `docs/DEPLOYMENT.md` is rewritten around this flow. Docker is not
available in the build VM, so the images and compose file were not run here.

**Group admin (6f.7).** The `feat/group-admin` branch reuses the existing
`ParticipantRole`, `Participant.mutedUntil`, `Conversation.description` and
`ConversationInvite` columns; one additive migration adds
`Conversation.avatarAttachmentId` (the sweep keeps the image). REST: `PATCH
/v1/conversations/:id` (title, description, avatar attachment), members
add/remove/role, invite create/list/revoke, `GET /v1/invites/:code` preview,
`POST /v1/invites/:code/join`, `POST /v1/conversations/:id/leave`, `PATCH
/v1/conversations/:id/mute`. Owner and admins manage members and info; only
the owner changes roles; groups pin for owner/admin only. Blocked pairs are
refused; owner leave passes ownership to the longest-standing admin, else the
longest-standing member; the last member closes the group. Each change posts a
`SYSTEM` message (no receipts, no unread badge). Sockets add
`conversation:update` and `conversation:removed`. Web: `GroupAdminPanel` in the
info panel and a `/join/:code` confirm screen. Server `group.test.ts` (7),
web `groupAdmin.dom.test.ts` (7). `npm run verify` passed all checks.

**Pin (6f.6).** The `feat/pin` branch uses the existing `Message.pinnedAt`,
`pinnedById` columns and the `(conversationId, pinnedAt DESC)` index; no
migration. `MessageDTO` gains `pinned: boolean` (false on tombstones). REST:
`POST /v1/messages/:id/pin { pinned }` returns `{ message }`;
`GET /v1/conversations/:id/pinned` returns `{ messages }`, newest pin first.
Any member can pin and unpin; pins are shared by the whole chat. Only plain
message types (not tombstoned, hidden-for-me, view-once or encrypted) can be
pinned; a chat holds at most 50 pins. Missing, foreign or hidden gives 404;
unsupported or full gives 400. Delete-for-everyone clears the pin. Socket: C→S
`message:pin` `{ messageId, pinned }` with an ack `{ ok, message?, error? }`;
S→C reuses `message:update`, limit 30/60 s. Web: a `Pin`/`Unpin` action, an
amber pin marker on the bubble, and a `PinnedTray` bar with count, latest
preview and a panel of `Jump` (through `focusMessage`) and `Unpin`. Server
tests cover pin/unpin, list order, refusals, the 50-pin cap, delete clearing
the pin and socket broadcast; web tests cover the action, tray, jump, unpin,
error and push. `npm run verify` passed all checks.

**Reactions (6f.3).** The `feat/reactions` branch uses the existing `Reaction`
table and its `(messageId, userId, emoji)` unique key; no migration. `MessageDTO`
now carries `reactions`: groups of `{ emoji, count, users: [{ id, displayName }] }`
in palette order. The palette is fixed (`REACTION_EMOJIS`, 8 emoji) and the
server refuses any other emoji. REST: `POST /v1/messages/:id/reactions { emoji }`
toggles, `DELETE /v1/messages/:id/reactions/:emoji` removes; both return
`{ reactions }`. Socket: C→S `reaction:toggle` with an ack, S→C
`reaction:updated` to the conversation room. The service refuses non-members
(403), tombstones (400) and blocked direct chats (403). A tombstone has no
reactions. Web: a `React` action opens the palette; chips under the bubble show
counts, toggle on click, and name who reacted on hover, focus or long-press. The
store updates optimistically, applies `reaction:updated`, reverts and shows a
short error under the bubble when the server refuses. Server tests cover
toggle on/off, invalid emoji, two-user counts, fetched page, outsider, tombstone,
block and socket broadcast; web tests cover chips, names, palette, optimistic
add/remove, error revert and push. `npm run verify` passed all checks.

**Navigation you can read (WP1).** The `feat/wp1-navigation` branch replaces the
floating icon dock with a bottom tab bar on phones (Chats, Calls, Status, Contacts,
More; each tab has an icon and a visible text label) and a left rail on desktop with
labels and a collapse toggle. Media, Settings and Admin live under More on phones
and below a divider in the rail. The active tab keeps the lit gem socket and adds a
gold bar and heavier label so colour is not the only cue. Missed calls show a count
badge with an accessible label, and an incoming call changes the Calls label to
"Ringing". The last screen, rail width and scroll position per tab persist in
localStorage. Inside a chat on a phone, a labelled "Chats" back button sits next to
Search and New chat buttons. Tests in `lib/nav.dom.test.ts`,
`components/layout/GemDock.dom.test.ts`, `screens/moreScreen.dom.test.ts` and
`hooks/useScrollMemory.dom.test.ts`. `npm run verify` passed all checks.

**Readability and accessibility (WP5).** The `feat/wp5-readability` branch raises every
sub-12px text size to 12px, sets body text to 16px and secondary text to 15px with a
line-height of 1.4 or more, and lifts low-opacity bone text to 60% (6.2:1). The
primary button gradient ends at `#8d3fc8` (4.7:1 with bone text) and the violet gem
is `#a06bff` (5.0:1 on basalt). `src/styles/contrast.test.ts` checks the text tokens,
the gradient stops, the type scale and guards against dim or tiny text returning.
The shell adds a skip link, a polite live region that names the active screen, and
the search, forward, lightbox and story overlays now share `useDialogFocus` (Esc,
focus trap, focus return) with `role="dialog"`. Inputs use 16px text and the admin
lookup field can shrink. `npm run verify` passed all checks.

**Feedback, errors and undo (WP3).** The `feat/wp3-feedback` branch adds a toast
viewport (`store/toast.ts`, `components/ui/Toast.tsx`) for short confirmations,
errors and Undo, and a themed `ConfirmDialog` built on `Modal`. Delete for everyone,
contact Block and Remove, group member Remove, session Sign out and the admin
actions ask first; Unpin, Delete for me, forward, pin, profile save, mute, invite
copy/create/revoke, block/remove and leave group give a toast, with Undo on unpin
and block. `window.confirm` is gone. The socket layer listens to browser offline and
online events, so the list, chat header and composer show the offline state at once
and reconnect when the network returns. Call errors use plain sentences, clear
themselves after 8 seconds and sit above the mobile tab bar. Hanging up your own
call shows the "Call ended" note with a plain reason ("You ended the call"), and
the admin screen uses word labels instead of raw enums. `npm run verify` passed all
checks.

**First run and empty states (WP2).** The `feat/wp2-first-run` branch adds a one-time
Welcome dialog after registration with three steps (find people, start a chat, call or
share) and actions to open Contacts or Chats; the flag is per account in
`lib/welcome.ts`. The empty home now has a "Start a chat" button, and the desktop
empty screen is plain ("Choose a conversation") with a "New conversation" button and
a getting-started list. Every empty state has one action or plain next step: Calls
("Go to chats"), Status ("Post a story"), Contacts ("Find people" focuses the search
box), Search ("Clear search"), the empty thread ("Write a message" focuses the
composer) and Shared media (says how to send one). Copy uses plain words; tests in
`lib/welcome.test.ts`, `components/onboarding/welcome.dom.test.ts` and
`components/chat/conversationList.dom.test.ts`. `npm run verify` passed all checks.

**Sign-in and registration, first half (WP4a).** The `feat/wp4a-auth` branch makes the
auth screen plain and safe: labels are "Username or email", "Password", "Username",
"Display name", "Email", buttons say "Sign in" / "Create account", and placeholders
are neutral. Demo accounts, the demo password, version and service lines appear only
in a dev build (`import.meta.env.DEV`); production shows no developer copy. The
masthead is compact at 360 px so the form fits sooner, and the page scrolls. Both
forms validate live after blur or submit with field-level messages, focus the first
invalid field, and show a show/hide password button. Server errors become plain
sentences in a focused alert, and fields carry names, autocomplete and keyboard
hints. Tests in `lib/authValidation.test.ts` and `screens/authScreen.dom.test.ts`.
`npm run verify` passed all checks.

**Hosting fixes.** The `fix/hosting-images` branch replaces the removed `minio/minio`
image in `docker-compose.prod.yml` with `pgsty/silo:RELEASE.2026-09-16T00-00-00Z`
(command `silo server /data`, health check `curl -fsS .../minio/health/live || mc
ready local`). `admin:first` now runs `node scripts/first-admin.mjs` instead of
`tsx`, so it works in the production image that installs no dev tools;
`docs/DEPLOYMENT.md` says so. `scripts/smoke.sh` gives the first HTTPS health check
up to 60 seconds so Tailscale can fetch the certificate. `npm run verify` passed all
checks.

**Usability self-test and two fixes.** `docs/USABILITY-TEST.md` records a self-run
pass in headless Chromium at 360×800, 640×400, 800×360 and 1280×800, with
screenshots in `docs/usability-test/`. It found two bugs, fixed on
`fix/usability-findings`: the Welcome dialog did not open after sign-up because
the pending flag was set after the shell mounted (`store/auth.ts`), and call
rows in the chat list said only "Call"; `ConversationDTO.lastMessage` now
carries call kind, status and length, so previews read "Video call · 35s" or
"Missed call". `npm run verify` passed all checks.

**Compact sign-in layout on small phones.** The `fix/auth-360-fit` branch tightens
spacing on the auth screen below 640 px (smaller crest and title, panel padding,
tabs and field gaps; hints and fields stay the same). At 360×800 the
"Create account" button now ends at y≈766 and is fully visible; "Sign in" ends at
y≈509. Screenshots `01-signin-360.jpg` and `02-register-360.jpg` are updated.
`npm run verify` passed all checks.

**Home-screen install.** The `feat/pwa-manifest` branch adds
`apps/web/public/manifest.webmanifest` (name VoidLink, standalone window, start
at `/`, dark theme colours) and PNG icons made from `logo.svg`: 192 and 512 px,
a 192 and 512 px maskable pair with the crest inside the safe zone, and an opaque
180 px `apple-touch-icon.png`. `index.html` links the manifest, the icons and the
phone web-app meta tags. `src/lib/installability.test.ts` checks the manifest
fields, each icon's PNG size and the `index.html` links; `docs/DEPLOYMENT.md`
notes the iPhone step (Add to Home Screen before push). In headless Chromium
over the built preview, the manifest loaded with no errors and the browser
reported no installability errors. `npm run verify` passed all checks.

**Account recovery (WP4b).** The `feat/wp4b-account-recovery` branch adds a
one-time recovery code: 16 letters and numbers in four groups
(`ABCD-EFGH-JKLM-NPQR`), stored only as an Argon2id hash in the new
`User.recoveryCodeHash` column. Sign-up returns it once and the shell shows a
"Save your recovery code" dialog (copy button) before the welcome dialog. The
login form's "Forgot password?" opens a reset form: username or email, code
(dashes, spaces and case are forgiven) and a new password. A reset changes the
password, spends the code, revokes every session and returns a fresh code.
`POST /v1/admin/users/:username/recovery-code` lets an admin issue a new code
from the account lookup (logged as `RESET_RECOVERY`). Shared validation lives in
`packages/shared/src/recovery.ts` and `schemas.ts`; server tests in
`tests/recovery.test.ts` (7), web tests for validation, screen, dialog, store
and admin lookup. `npm run verify` passed all checks.

**Recovery flow in the browser.** The `fix/recovery-flow-check` branch walks
the whole recovery flow in headless Chromium at 360×800 against the local dev
stack: sign up, the recovery code dialog (copy works), the Welcome dialog after
it closes, sign out, reset with the code in lower case and without dashes, the
new code dialog with no Welcome, the old password refused and the new one
accepted, the admin lookup -> "New recovery code" confirm and code dialog, and
a reset with that admin-issued code. One issue was found and fixed: at 360 px
the code wrapped in the middle of a group, so `RecoveryCodeDialog` now uses
`text-base` and `tracking-[0.06em]` below 640 px and all four groups stay on
one line. Screenshots `15`–`19` are in `docs/usability-test/` and the results
are in `docs/USABILITY-TEST.md`. `npm run verify` passed all checks.

**Push notification fixes after the browser check.** The `fix/push-arrives`
branch follows up Phase 6c. In a cloud Chromium at 360×800 with VAPID keys in
the dev API, "Turn on push" got a real FCM subscription and stored the row, and
"Send test" answered "Sent to 1 device." with FCM accepting the send, but in
30–45 s nothing reached the service worker: `getNotifications()` stayed empty
and the quiet-hours zone report that the worker sends on every push never moved
the subscription row. Real delivery is still unproven and stays on the
`docs/DEPLOYMENT.md` checklist. A push handed straight to the worker with
`ServiceWorker.deliverPushMessage` showed a notification with the sender, text,
`/icons/icon-192.png`, `/icons/badge-96.png`, the chat tag and
`/?conversation=<id>`; that URL opened the thread and cleared the query. Two
real bugs were fixed in `apps/web/public/sw.js`: the notification `icon` and
`badge` were `/logo.svg`, which Chromium cannot decode for notifications (now
PNG, with a new 96 px white silhouette `icons/badge-96.png`), and a notice
replacing an older one with the same chat tag was silent because `renotify` was
not set (now true when a tag is present). `src/lib/pushWorker.test.ts` runs the
worker in a sandbox and covers push display, plain-text and empty payloads, the
zone report, click focus/navigate and new-window paths (8 tests). `npm run
verify` passed all checks.

**Status honesty.** The `docs/a1-status-honesty` branch aligns README,
`docs/RELEASE-NOTES.md` and `docs/KNOWN-GAPS.md` with what was actually run:
the README status block says feature-complete, the stack ran on one real
machine, and calls, phone voice notes and push are not proven on real devices.
The release notes split what the owner verified on the Linux laptop (stack
start, HTTPS health, upload round trip, LiveKit and coturn on the Tailscale IP,
`admin:first`) from what is not verified yet (phone, second person, calls,
group calls, push, backup/restore). No code changed.

**Group calls over HTTPS (`wss://`).** The `fix/livekit-wss` branch makes
LiveKit signaling reachable from the HTTPS app: `docker-compose.prod.yml` also
publishes LiveKit 7880 on `127.0.0.1`, `scripts/tailscale-serve.sh` fronts it on
HTTPS 7443 (tailnet only; it refuses Funnel on any port, checks that 443, 9443
and 7443 are listed), `generate-secrets.mjs` writes `LIVEKIT_URL=wss://<host>:7443`,
`preflight.sh` requires that URL, and `smoke.sh` creates and deletes a throwaway
LiveKit room and upgrades a WebSocket through `wss://<host>:7443`. Media stays
on the Tailscale IP. The web store now turns any LiveKit room failure into
"Group calls are not available right now.", covered by
`groupCallAvailability.test.ts`; 1-to-1 calls do not use LiveKit. Not run on a
real host or phone here; logged in `docs/KNOWN-GAPS.md`.

**No package downloads at start-up.** The `fix/no-runtime-downloads` branch
moves `prisma` (6.19.3) and `tsx` (4.23.15) to pinned dependencies of
`apps/server` so the production image, which installs only production
dependencies, has them. `docker/server-entrypoint.sh` runs
`./node_modules/.bin/prisma migrate deploy` and `exec node --import tsx` (no
`npx`), `scripts/restore.sh` uses the prisma binary at
`/app/node_modules/.bin/prisma`, and `docker/server.Dockerfile` runs the same
prisma binary at build time. `scripts/smoke.sh` checks inside the API container
that the entrypoint calls no downloader and both tools are present;
`scripts/check-prod-defaults.mjs` fails the build if that regresses. The image
was not rebuilt here (no Docker); the entrypoint command was checked locally.
`npm run verify` passed all checks.

**Host firewall, awake laptop and status.** The `fix/host-firewall-sleep`
branch adds a firewall check to `scripts/preflight.sh`: when `ufw` or
`firewalld` is active and the call ports (TCP/UDP 3478, 5349, TCP 7880-7881,
UDP 49160-49200 and 50000-50100) are not allowed on `tailscale0`, it prints a
WARN with the exact allow commands (checked with stub `ufw`/`firewall-cmd`:
missing rules, all rules, unreadable rules, trusted zone yes/no). New
`scripts/status.sh` prints containers, Serve and Funnel status (warns if
Funnel is on or 9443/7443 is missing), disk space and the last backup date.
`docs/DEPLOYMENT.md` gains "Keep the laptop awake" (lid and idle suspend,
reboot containers, check `tailscale serve status`) and firewall notes. Not run
with real Docker, Tailscale, ufw or firewalld here.

**Backups that survive the laptop.** The `fix/backup-schedule` branch makes
`scripts/backup.sh` keep the newest 7 dumps and media archives (`--keep=N` to
change) and adds `scripts/restore-test.sh`: it restores the newest (or a given)
dump into a throwaway `voidlink_restore_test` database, compares row counts for
users, conversations, participants, messages, attachments and push
subscriptions with the live database, drops the throwaway database, and exits
1 on a mismatch (live data is never touched). `docs/DEPLOYMENT.md` documents a
daily cron line and systemd timer, the restore test, and the free off-machine
option (a folder already synced by Syncthing, with a warning that backups hold
private messages). Script logic checked with a stub compose wrapper (pruning
keeps 3 of 10 with `--keep=3`, restore pass/mismatch/error); not run against
Docker here. `npm run verify` passed all checks.

**Friend guide.** The `docs/friends-guide` branch adds `docs/FRIENDS.md`, one
page for a non-technical friend on a phone: install Tailscale with their own
free account, accept the laptop share, create the account and save the recovery
code, add VoidLink to the home screen (Android Chrome and iPhone Safari), allow
microphone/camera/notifications and fix a blocked permission, and a
symptom → cause → fix table. `docs/DEPLOYMENT.md` gains "Sharing the laptop
with friends": share steps, what was and was not confirmed through a device
share (HTTPS 443, uploads 9443, signaling 7443, call ports), the fallback (a
separate Tailscale account for hosting, up to five friends), and the Tailscale
sidecar container listed as a known option, not built. `docs/RELEASE-NOTES.md`
tells friends to accept the share. No code changed.

**Chat actions and composer (WP7).** The `feat/wp7-chat-actions` branch replaces
the hidden row of per-message text buttons with one actions menu
(`MessageActionsMenu.tsx`): opened from a visible 44 px button (hover on
desktop), a right-click, or a 500 ms touch long-press; Reply, React, Copy,
Forward, Pin/Unpin, Edit, then Delete for me and Delete for everyone last in
danger colour. It has menu roles, arrow/Home/End/Escape keys, outside-click
close and focus return; delete for everyone keeps the confirm dialog with
"Delete for everyone" on the button; delete for me shows an Undo toast backed by
a new `POST /v1/messages/:id/restore` route and `message:restored` socket event
that drops the hide row (server test added). Copy uses
`navigator.clipboard` with a textarea fallback. Own bubbles show a delivery
word (Sending, Sent, Delivered, Read, Not sent); send failures get `role="alert"`
and a 44 px Retry. A new incoming message in the open chat (not own sends, not
the first page) is announced in the polite status line. The composer has 44 px
attach, mic, send, remove, cancel and view-once controls; the mic records while
held (pointer or Enter/Space), slides left 80 px to cancel, and releases into a
preview with playback, Send voice note and Delete; a click path records until
Done or Cancel for keyboard and screen readers. Uploads can be cancelled
(`uploadMedia` takes an AbortSignal), staged photos open the lightbox preview,
the mic has a first-use "Hold to record, slide to cancel" hint stored in
localStorage, and upload errors show as alerts. New `messageActions.dom.test.ts`
and `composerWp7.dom.test.ts`; reply/reactions/edit/pin/forward tests open the
menu first. Not viewed in a real browser.

**Calls that explain themselves (WP6 / C2).** The `feat/wp6-calls` branch adds a
pre-call check (`store/precall.ts`, `components/call/PreCallDialog.tsx`). On the
first call in a browser, a dialog explains that the browser will ask for the
microphone (and camera for video) and lists the devices; the flag is
`voidlink.call-check-seen`. A blocked microphone or camera, a plain HTTP page and
an old browser get a help dialog with "Try again" or "Close". Chat header call
buttons (now 44 px) and Calls screen rows go through this check. Direct and group
calls share worded 44 px controls (`CallControls.tsx`: Mute/Unmute, Video off/
Video on, Share screen/Stop share) with End call / Leave call set apart behind a
divider. The call line shows "Ringing…", "Connecting…" or the timer in 14 px
text, announces phase changes in a polite status region, names the connection
quality in words and shows "Weak connection. Your call may freeze or cut out."
when it is poor. The incoming banner has 44 px Accept and Decline buttons;
focus moves to Accept and returns on decline. The "Call ended" note stays for
ten seconds and offers "Call again" (or "Rejoin" for a running group call)
through the same check. New `precall.dom.test.ts`, `callControls.dom.test.ts`,
`screens/callsEntry.dom.test.ts`; store and e2e selectors updated. Not viewed in
a real browser or phone.

**C1/C2 browser check (WP7, WP6).** The `fix/c1-c2-ui-review` branch checks the
composer, message actions sheet, pre-call dialog, call controls, incoming banner
and weak-connection prompt in headless Chromium at 360×800 with two seeded
accounts and fake media devices. Shots 37–43 are in `docs/ux-audit/`. Two breaks
were fixed: the chat header cut the peer name (header gap is now `gap-2` on
phones), and the call controls bar wrapped at 360 px with the divider left alone
(divider and end button now share a wrapper that wraps together, and the phone
padding and gaps are smaller). Tests `callControls.dom.test.ts` and
`callsEntry.dom.test.ts` guard both fixes. `docs/KNOWN-GAPS.md` records what is
still unverified: real touch, group controls (no LiveKit here), and a real
connected call (no ICE candidates; the active and poor state was set in the
store).

**Settings you can understand (WP8).** The `feat/wp8-settings` branch makes the
Settings screen plain and working. The five sections sit in one scrollable row
of 44 px tabs; every switch and select has a one-line hint; switches are 44 px
wide with a clear knob. Theme intensity now previews at once (it scales the glow
tokens) and saves on release. Sound packs preview through Web Audio tones with a
Play preview button, and Silent turns the button off. High contrast and Larger
text are new account settings (`highContrast`, `largerText`; additive migration
`20261222000000_settings_accessibility`) that add classes on the page root.
Film grain now turns the grain layer off. Saves confirm with one toast per panel;
a failed save reverts the switch and shows the error. The Profile hint drops the
roadmap copy; Devices shows plain names ("Chrome on Linux") and a full 44 px
Sign out button. Tests: `settingsScreen.dom.test.ts`, `lib/sound.test.ts`,
`lib/deviceName.test.ts`, `styles/contrast.test.ts`, server `settings.test.ts`.
Shots 44–48 in `docs/ux-audit/`; `docs/KNOWN-GAPS.md` lists what is still
unverified (real phone, screen reader, other screens with the two new modes,
app-wide message/call sounds).
