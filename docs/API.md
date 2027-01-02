# VoidLink — REST API

Contract between the server, the web client and future native clients. Only the
endpoints that have landed are documented here; §5 of [PLAN.md](PLAN.md) lists the
full surface.

## Shape of every response

Success is `{ "data": <payload> }`. Failure is:

```json
{ "error": { "code": "BAD_REQUEST", "message": "…", "details": {} } }
```

`details` is present for validation failures. Authenticated endpoints expect
`Authorization: Bearer <accessToken>`; a 401 means the access token is expired or
missing, and the client rotates it through `POST /v1/auth/refresh` before retrying.

---

## Message timeline

```
GET /v1/conversations/:id/messages
```

Pages one conversation, always returning rows oldest-first. The caller must be an
active participant; hidden messages are omitted.

| Name     | Required | Meaning                                                        |
| -------- | -------- | -------------------------------------------------------------- |
| `before` | no       | Exclusive sequence cursor: the page of messages older than it. |
| `after`  | no       | Exclusive sequence cursor: the page of messages newer than it. |
| `limit`  | no       | 1–60, default 30.                                              |

`before` and `after` are mutually exclusive (`400` when both are sent). With
neither, the newest page is returned. The response is
`{ messages: MessageDTO[], hasMore: boolean }`; `hasMore` describes the direction
that was paged, so it means “older messages exist” for `before` and “newer
messages exist” for `after`.

A client that opens the thread at an older hit asks for the page ending on it
(`before = seq + 1`) and the page after it (`after = seq`), merges both, then uses
`after = <newest loaded seq>` to keep paging forwards.

---

## Shared media

```
GET /v1/conversations/:id/media
```

Pages one chat's shared media, newest message first. The caller must be an
active participant; an outsider gets `404`.

| Name     | Required | Meaning                                                        |
| -------- | -------- | -------------------------------------------------------------- |
| `kind`   | no       | `image`, `video`, `voice` or `file`. Default: images, videos, voice notes and files. |
| `cursor` | no       | Opaque value from a previous response's `nextCursor`.           |
| `limit`  | no       | 1–60, default 60.                                               |

The response is `{ media: ConversationMediaItemDTO[], hasMore: boolean, nextCursor: string | null }`.
`media` is ordered by message time descending, then attachment id descending,
so equal times page without gaps or repeats. Pass `nextCursor` back unchanged
for the next older page; it is `null` when `hasMore` is false.

A `viewOnce` item is listed with `url: null` and `thumbnailUrl: null`. Open it
with `POST /v1/attachments/:id/view`, which issues the one-time URL once; after
the burn it reports `openedAt` and still has no URL. File items (`kind: 'FILE'`)
carry their MIME type, size and a signed URL; the DTO has no original file
name. Purged rows, media on messages deleted for everyone, media hidden by the
caller and media from a blocked sender are omitted. Unknown `kind`, a bad
`cursor` or a bad `limit` answer `400` with `BAD_REQUEST`.

```bash
curl -s "$API/v1/conversations/$CHAT/media?limit=60" \
  -H "Authorization: Bearer $TOKEN"

curl -s "$API/v1/conversations/$CHAT/media?cursor=$NEXT_CURSOR" \
  -H "Authorization: Bearer $TOKEN"
```

## Media gallery

```
GET /v1/media/gallery
```

Pages shared media across every chat the caller is still in, newest message
first. It takes the same `kind`, `cursor` and `limit` parameters as the chat
media list, plus `q` for search. The response is
`{ media: GalleryMediaItemDTO[], hasMore: boolean, nextCursor: string | null }`.
Each item is a `ConversationMediaItemDTO` plus `conversationId` and
`conversationName` (the group title, or the other person's display name).

| Name | Required | Meaning |
| ---- | -------- | ------- |
| `q`  | no       | Search text, 1–100 characters after trim. Matches the chat title, another member's display name or the file type text (for example `pdf` or `image`), without case. Blank text is ignored. |

`q`, `kind`, `cursor` and `limit` combine in one query, so each page holds
only matches and `nextCursor` stays correct. Search runs in the database query,
not on the loaded page.

Only chats where the caller is an active participant and that are not deleted
are searched. The same block, hidden-message, tombstone, purge and view-once
rules apply as the chat media list. A missing session answers `401`; an unknown
`kind`, a `q` longer than 100 characters or not a single string, a bad `cursor`
or a bad `limit` answers `400` with `BAD_REQUEST`.

```bash
curl -s "$API/v1/media/gallery?limit=60" -H "Authorization: Bearer $TOKEN"

curl -s "$API/v1/media/gallery?q=ward&kind=image" \
  -H "Authorization: Bearer $TOKEN"

curl -s "$API/v1/media/gallery?cursor=$NEXT_CURSOR" \
  -H "Authorization: Bearer $TOKEN"
```

---

## Message search

```
GET /v1/messages/search
```

Full-text search over every conversation the caller is currently in, or over one
conversation. The index is the trigger-maintained `messages.searchVector`
(`simple` configuration); ranking uses `voidlink_message_rank()`
(`ts_rank_cd` with field weight A).

### Query parameters

| Name             | Required | Meaning                                                                                                                                                                                                                                                  |
| ---------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `q`              | yes      | 2–200 characters. Words are lowercased and matched as prefixes (`mono` finds `monolith`), combined with AND; at most 12 words are used. Words may be in any script: Arabic, Cyrillic and accented letters are kept, punctuation and symbols are dropped. |
| `conversationId` | no       | Restricts the search to one conversation the caller is an active member of.                                                                                                                                                                              |
| `cursor`         | no       | Opaque value from a previous response's `nextCursor`.                                                                                                                                                                                                    |
| `limit`          | no       | 1–60, default 20.                                                                                                                                                                                                                                        |

### Response

```json
{
  "data": {
    "hits": [
      {
        "message": {
          "id": "cmmsg…",
          "conversationId": "cmconv…",
          "seq": "4821",
          "type": "TEXT",
          "body": "The monolith answers at dawn",
          "sender": { "id": "cmuser…", "displayName": "Ashka Vorn" },
          "createdAt": "2026-12-04T10:00:00.000Z"
        },
        "snippet": "The \u0001monolith\u0002 answers at dawn"
      }
    ],
    "hasMore": true,
    "nextCursor": "0.060792714:4821"
  }
}
```

- `message` is the same `MessageDTO` that `GET /v1/conversations/:id/messages`
  returns (receipts, attachments and call context included); the example is trimmed.
- `snippet` is `ts_headline` output. Matches are wrapped in U+0001 (start) and
  U+0002 (end), never in HTML tags, so a client can highlight them without parsing
  markup. The client renders the body as text, not as HTML.
- Ordering is relevance descending, then `seq` descending so equal ranks show the
  newer message first.
- Pass `nextCursor` back as `cursor` for the next page. The value is opaque; it is
  not a message id and its internal format may change. Send it unchanged.
- `nextCursor` is `null` when `hasMore` is false.

### What is never returned

A hit is omitted when the message is E2EE ciphertext, deleted for everyone,
soft-deleted, view-once, or past its disappearing-message expiry; when the caller
has hidden it with delete-for-me; or when the caller is no longer a participant of
its conversation. The `conversationId` filter cannot widen this: passing a
conversation the caller is not in returns an empty page.

### Errors

| Status | Code               | When                                                                  |
| ------ | ------------------ | --------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR` | `q` missing, shorter than 2 or longer than 200; `limit` out of range. |
| 400    | `BAD_REQUEST`      | `cursor` cannot be decoded (`Invalid search cursor`).                 |
| 401    | `UNAUTHORIZED`     | No valid access token.                                                |
| 429    | `RATE_LIMITED`     | More than 30 searches in a minute for one account.                    |

The search bucket is per account, not per connection, and it is shared when
`REDIS_URL` is set: every server instance counts into the same key and the count
survives a restart. Without `REDIS_URL` each process keeps its own bucket. The
upload and call buckets work the same way, each with its own key space.

A query that contains no searchable word (for example `..`) is not an error: it
returns `{ hits: [], hasMore: false, nextCursor: null }`.

### Example

```bash
curl -s "$API/v1/messages/search?q=monolith&limit=3" \
  -H "Authorization: Bearer $TOKEN"

curl -s "$API/v1/messages/search?q=monolith&conversationId=cmconv…" \
  -H "Authorization: Bearer $TOKEN"

curl -s "$API/v1/messages/search?q=monolith&cursor=0.060792714%3A4821" \
  -H "Authorization: Bearer $TOKEN"
```

The web client uses it through `useSearchStore` (`apps/web/src/store/search.ts`)
and `SearchPanel` (`apps/web/src/components/chat/SearchPanel.tsx`). Selecting a hit
calls `useChatStore.focusMessage`, which loads the page ending on the hit
(`before = seq + 1`) when it is not already loaded, then scrolls to and flashes
the row.

---

## Stories

```
GET  /v1/stories
POST /v1/stories
POST /v1/stories/:id/view
GET  /v1/stories/:id/views
```

A story lives for 24 hours. `POST /v1/stories` takes `kind` (`IMAGE`, `VIDEO` or
`TEXT`), an optional `visibility` (`CONTACTS`, `CLOSE_CIRCLE` or `ONLY_ME`,
defaulting to the account's setting), a `caption`, and — for a photo or video — an
`uploadId` from the presigned upload flow. Text stories also take a `background`
gradient token. The response is the new `StoryDTO`.

`GET /v1/stories` returns `{ groups: StoryGroupDTO[] }`, one group per author,
oldest story first. The server decides who sees what: the author's contacts see
`CONTACTS` stories, favourite contacts also see `CLOSE_CIRCLE`, and `ONLY_ME` is
returned to the author alone. A block hides stories both ways.

`POST /v1/stories/:id/view` records one view per viewer and answers
`{ viewCount }`. `GET /v1/stories/:id/views` lists `{ views, viewCount }` to the
author only. Media URLs are short-lived signed links; a story past its fuse
answers `404` on the media route even if the sweep has not run yet.

---

## Contacts, blocks and reports

```
GET    /v1/contacts
POST   /v1/contacts
PATCH  /v1/contacts/:userId
DELETE /v1/contacts/:userId

GET    /v1/contacts/blocked
POST   /v1/contacts/blocks
DELETE /v1/contacts/blocks/:userId

GET  /v1/contacts/reports
POST /v1/contacts/reports
```

A contact is one row per owner and account. `POST /v1/contacts` takes `{ userId }`
and answers the new `ContactDTO`; adding the same account twice keeps one row and
revives a contact that was removed. `PATCH /v1/contacts/:userId` takes
`{ alias?, favorite? }`; `favorite` puts the contact in the close circle, so they
also see `CLOSE_CIRCLE` stories. `DELETE /v1/contacts/:userId` hides the contact
without deleting the row, so adding it again restores it.

`POST /v1/contacts/blocks` takes `{ userId, reason? }` and answers the blocked
account. A block hides the contact from both lists, hides stories both ways,
stops direct messages and calls in both directions, stops a new group or direct
chat from adding either account, and refuses direct call answers that were
ringing when the block was set. You must unblock an account before you can add
it as a contact. `GET /v1/contacts/blocked` lists your blocks;
`DELETE /v1/contacts/blocks/:userId` removes one.

A block also applies inside a shared group, on the server:

- The blocked account is left out of the blocker's `ConversationDTO.participants`
  (the group is not split or hidden; other members still see everyone).
- The blocked account is not rung for a group call started by the blocker, and
  the blocker is not rung for a group call started by the blocked account. The
  call's participant list leaves that pair out.
- An invite link whose group creator or member blocks the joiner answers
  `state: 'BLOCKED'` on preview and `403` on join.
- A group message from a blocked sender arrives collapsed for the blocker: the
  same `MessageDTO` with `senderBlocked: true` and with `sender`, `body`,
  `replyTo`, `attachments`, `reactions`, `call` and receipts withheld. The
  blocker's `MessageDTO`s from other members stay full, and the sender and other
  members receive the full message. Live `message:new`, `message:update` and
  `message:deleted` events are tailored per socket the same way.
- Blocked senders are left out of the blocker's message search hits and pinned
  list, do not raise the blocker's unread count, and their group preview is
  `{ body: null, blockedSender: true }`. A reaction or typing event from a
  blocked account is hidden from the blocker in the shared group. Presence is
  not shared between blocked accounts either way.
- A new-message push, and a missed-call push or notification, is not sent to an
  account that blocked the sender or caller.

`GET /v1/messages/:id/reveal` answers `{ message: MessageDTO }` with the full
message for a member of its conversation, so the blocker can tap "Blocked user,
tap to show" and see that one message. A hidden message, a message the caller
cannot see, or an outsider answers `404`. The next page load shows the message
collapsed again.

`POST /v1/contacts/reports` takes `{ userId, category, details? }` where
`category` is `SPAM`, `HARASSMENT`, `NUDITY`, `VIOLENCE`, `IMPERSONATION`, `SCAM`
or `OTHER`. It stores an `OPEN` report for the moderation queue and returns the
`ReportDTO`; the other account is not told. `GET /v1/contacts/reports` lists the
reports the caller filed.

The recipient's `whoCanMessage` setting is enforced when a direct message is sent:
`CONTACTS` admits only accounts the recipient lists as contacts, and `NOBODY`
refuses the message with `403`.

---

## Web Push

```
GET    /v1/push/key
GET    /v1/push/subscriptions
POST   /v1/push/subscribe
DELETE /v1/push/subscribe
POST   /v1/push/test
POST   /v1/push/zone
PATCH  /v1/push/zone
```

`GET /v1/push/key` needs no session and answers `{ enabled, publicKey }`. When the
server has no VAPID keys, `enabled` is `false` and `publicKey` is `null`; the
client must then leave push off instead of asking for permission.

`POST /v1/push/subscribe` takes the browser's subscription verbatim:
`{ endpoint, keys: { p256dh, auth }, userAgent? }`. The endpoint must be https.
One row is kept per endpoint: a browser that signs in as another account moves
that endpoint to the new account, so the previous account stops receiving its
notifications. The response is the stored `PushSubscriptionDTO` with a `201`.
`GET /v1/push/subscriptions` lists the caller's own rows.

`DELETE /v1/push/subscribe` takes `{ endpoint }` and answers `{ removed }`.
Deleting an endpoint that is already gone is not an error; it answers
`false`. Only the caller's own row can be deleted.

A device belongs to one account at a time. `POST /v1/auth/register`,
`POST /v1/auth/login` and `POST /v1/auth/reset-password` accept an optional
`pushEndpoint` (an https URL, the same rule as subscribe). After the sign-in
succeeds, when that endpoint still has a row for another account, the server
deletes the old row before it issues the session; a sign-in by the same account
keeps its row. A cleanup failure is logged and never blocks the sign-in. The web
app sends the browser's current endpoint when it has one, then unsubscribes the
browser subscription when the device was recorded for another account
(`voidlink.push-owner` in local storage). A client that sends no `pushEndpoint`
still keeps one row per endpoint: the next `POST /v1/push/subscribe` moves the
row to the new account.

`POST /v1/push/test` sends one notification to every subscription the caller
holds and answers `{ enabled, sent, failed, removed }`. `removed` counts
subscriptions the push service reported gone (`404`/`410`), which are deleted.
Other failures raise the row's `failureCount` and are not fatal, because a
push service outage must not lose the device. Without VAPID keys the answer is
`{ enabled: false, sent: 0, failed: 0, removed: 0 }`.

Every push carries `report: { subscriptionId, token }` in its payload. A service
worker that a push wakes can then send the device zone with
`POST /v1/push/zone`, which takes `{ subscriptionId, token, timeZone }` and
answers `{ updated }`. The route needs no session: the token is signed by the
server for that one subscription. It writes `PushSubscription.timeZone` for that
device only, and only when a quiet-hours window is saved; the two times stay as
set. A wrong token is `403`, an unknown subscription is `404`, and an unknown
zone name is `400`.

`PATCH /v1/push/zone` is the same move from an open app. It needs a session and
takes `{ endpoint, timeZone }`, and writes the zone of that one subscription of
the caller. An endpoint the caller does not own is `404`. Both routes answer
`{ updated: false }` when the stored zone is already the reported one.

Delivery respects `UserSettings.pushEnabled`: `sendToUser` (used by the test
route with the switch bypassed) sends nothing for an account that turned push
off.

A new message pushes to every recipient account that has no open tab. The title
is the sender's display name, the body is the text (at most 140 characters) or
the attachment kind, the tag is the conversation and the URL is
`/?conversation=<id>`, which the shell reads on start to open that thread. Encrypted
and view-once messages send only "Sent a message" or the attachment kind. A
retried `clientId` stores and pushes once.

Message and missed-call pushes go through a small in-process queue. The send or
call route answers before push work starts, so a slow or failing push service
never delays or fails the send. The queue runs up to 4 jobs at a time, holds at
most 500 waiting jobs (a new job above that is dropped with a log line), gives
each job attempt 30 seconds, and tries a job that throws once more after 500 ms.
Each subscription call has a 5-second timeout and up to 3 attempts in total,
with 500 ms and 2 s between attempts. A push service answer of 404 or 410
deletes that subscription at once and is not retried. Any other failure raises
`failureCount` once, after the last attempt. `POST /v1/push/test` sends at once
and still reports `{ enabled, sent, failed, removed }`. The queue is in memory:
a restart drops waiting pushes, and each API instance has its own queue.

A mention is `@username` in the text of a message. A mentioned person in that
conversation gets one notification even when a tab is open, with the body
`Mentioned you: <preview>`. The server reads mentions only from readable text:
a text message that is not encrypted or view-once. A name outside the
conversation, including a name that matches nobody, sends nothing. The mention
must be inside the message body; it stays as written in the chat.

A missed call pushes to the callees whose tabs are closed, with the caller's
display name as the title, `Missed call` or `Missed video call` as the body, the
tag `call:<callId>` and the URL of the call's conversation. A refusal (`DECLINED`) does not push, because the caller
was in the app. Both paths respect `UserSettings.pushEnabled`, use the same
queue, and never fail the call or the send.

Quiet hours also apply to message, mention and missed-call pushes.
`PATCH /v1/users/me/settings` takes `dndStartsAt` and `dndEndsAt` as `HH:MM`
strings (or `null` to clear them) and `timeZone` as an IANA zone name (or
`null`). Each device reads the window on its own zone (`PushSubscription.timeZone`)
and, when it has none, on the account zone from `UserSettings.timeZone`; without
either it reads the window in UTC. The start is inside the window and the end is
not, and a start later than the end crosses midnight. An unset, equal or
malformed pair means no quiet hours. An unknown zone or a time that is not
`HH:MM` is refused with `400`. A push inside the window is skipped, not queued.
`POST /v1/push/test` and the Settings test button ignore the window. The web app
sends a `timeZone`-only settings patch on its own when the device zone differs
from the saved one, and then the same zone for this device's subscription, so a
trip moves this device and leaves the two times as they were.

---

## Account recovery

Sign-up (`POST /v1/auth/register`) answers `{ user, accessToken, recoveryCode }`.
The code is 16 letters and numbers in four groups of four, e.g.
`ABCD-EFGH-JKLM-NPQR`. It is shown once; the server stores only an Argon2id
hash (`User.recoveryCodeHash`).

```
POST /v1/auth/reset-password
{ "identifier": "ashka", "recoveryCode": "ABCD-EFGH-JKLM-NPQR", "newPassword": "…" }
```

`identifier` is a username or email; the code ignores case, spaces and missing
dashes. On success the password changes, the code is spent, every existing
session of the account is revoked, a new session is issued and the answer is
`{ user, accessToken, recoveryCode }` with a fresh code. A wrong code and an
unknown account both answer `401` with `That username or recovery code is not
correct`; a banned account with the right code is `403`, while a wrong code for
a banned account is the same `401`; a malformed code or a short password is
`400`. The route shares the auth rate limit (10 per minute per IP). Sign-in
behaves the same way: an unknown name, a wrong password and a banned account
with a wrong password all give `401` with `Invalid credentials`; a banned
account with the right password gives `403` with `This account is suspended`.

```
POST /v1/admin/users/:username/recovery-code   (admin only)
```

Replaces that account's recovery code with a new one and returns
`{ recoveryCode }` once. The old code stops working at once. The action is
written to the moderation log as `RESET_RECOVERY`. An unknown username is `404`
and a banned account is `400`. Anyone who is not an admin gets `403`.

---

## Invite-only sign-up (WP-F F1)

`POST /v1/auth/register` takes an optional `inviteCode`. The gate is on when
`INVITE_ONLY` is true (the default in production; off in development and tests)
**and** the database has at least one account. Only the very first account on
an empty database is exempt, so the owner can register it and promote it with
`admin:first`. From the second account on, every sign-up needs a code, even
before an admin is promoted. The sign-in form does not require the code either:
a blank field is sent without `inviteCode` and the form shows the server's
answer, so the first account on an empty server can register in the app.

Refusals are `403` and never echo the submitted code:

| Case | Message |
| --- | --- |
| No code while the gate is on | `Sign-up is invite-only. Ask the owner for an invite code.` |
| Unknown code | `That invite code is not valid` |
| Code revoked | `That invite code was revoked` |
| Code past `expiresAt` | `That invite code has expired` |
| Code at `maxUses` | `That invite code has reached its use limit` |

Invite-gated sign-ups run one at a time under a database lock: on an empty
database two requests cannot both take the first-account exemption. The code is
checked and spent in the same transaction as the account row, so two sign-ups
cannot share one use and a duplicate username does not burn a code. A missing
code is refused before the password is hashed. Codes are 16 URL-safe characters
(96 random bits), stored in
`signup_invites` so the Admin screen can show and copy them. They are never
written to the API logs: the logger redacts `invite` keys and `?invite=` query
values, and the nginx access log records `$uri` only (no query string).

```
GET  /v1/admin/signup-invites            (admin only)
POST /v1/admin/signup-invites            (admin only)
POST /v1/admin/signup-invites/:id/revoke (admin only)
```

- `GET` answers `{ invites: SignupInviteDTO[] }`, newest first, at most 100.
  Each row has `{ id, code, maxUses, uses, expiresAt, revokedAt, state,
  createdAt, createdBy }`; `state` is `VALID`, `EXPIRED`, `REVOKED` or `USED`
  (the order is revoked, expired, used).
- `POST` takes `{ maxUses?, expiresInHours? }` — `maxUses` 1–500 (default 1,
  one-time), `expiresInHours` 1–2160 (default 168, seven days) — and answers
  `201 { invite }` with the new code. The Admin screen builds the share link
  `https://<host>/?invite=<code>`; the sign-in page opens registration with the
  code filled in and removes the query string from the address bar.
- `POST .../revoke` answers `{ invite }`; revoking twice gives the same answer,
  an unknown id is `404`. Revoke uses the row id, never the code, so codes do
  not appear in request paths or access logs.
- Guests get `401` and a signed-in non-admin gets `403` on all three routes.
  The two writes count against the admin limit (60 per minute per admin).
- Invite code attempts on `POST /v1/auth/register` have their own limit: 10 per
  minute per client IP, applied only when the gate is on and the body carries a
  code, so guessing is slowed even while the general auth limit is off on test
  servers. A refused guess and a successful sign-up both count.

---

## Pinned and archived chats (WP-F F2)

Each account keeps its own pinned and archived chats on its `participants` row
(`isPinned`, `isArchived`; no migration, both columns already exist). Other
members never see another account's pins or archive. Every `ConversationDTO`
now carries `pinned` and `archived` for the viewer.

- `GET /v1/conversations` lists the chats this account has not archived.
  `GET /v1/conversations?archived=1` lists the archived ones instead. In both
  lists pinned chats come first; inside each group the newest message comes
  first. Each list holds at most 60 chats.
- `POST /v1/conversations/:id/pin` with `{ pinned: true | false }` answers
  `{ conversation }`. An account can pin at most 5 chats: the sixth pin is
  `400` with `You can pin up to 5 chats. Unpin one first.` The count is checked
  and set in one transaction under a per-account database lock, so two pins
  sent together cannot pass the limit. A pinned chat must not be archived; pinning an archived chat is `400`
  with `Unarchive this chat before you pin it`. Unpinning an unpinned chat is a
  no-op.
- `POST /v1/conversations/:id/archive` with `{ archived: true | false }` answers
  `{ conversation }`. Archiving also clears the pin, which frees its pin slot.
  Archiving hides the chat from this account's main list and puts it in the
  archived list; the other members still see it in their main list.
- A new message (`send`, socket `message:send`, or a forward) un-archives the
  chat for every member whose archive flag is set and who is not muted at that
  moment (`mutedUntil` null or in the past). A muted member keeps the chat in
  the archived list; the archived row still shows the new preview and count.
  Each changed member gets `conversation:update` with `archived: false`, so an
  open tab moves the chat back to the main list. The sender is included. A
  group system message (member added, left, role change) does not un-archive.
- Starting a direct chat again with a person whose chat this account archived
  (`POST /v1/conversations { type: 'DIRECT' }`) returns the same chat with
  `archived: false` and emits `conversation:update`; the other member's copy is
  unchanged.
- A non-member gets `403` (`You are not part of this conversation`); a missing
  conversation is `404`; a malformed body is `400`.

---

## Starred messages and Saved messages (WP-F F3)

Stars are private to one account. `MessageDTO` now carries `starred` for the
viewer. `ConversationDTO` now carries `saved`: true only for the caller's own
single-member "Saved messages" chat.

- `POST /v1/messages/:id/star` with `{ starred: true | false }` answers
  `{ message }`. Starring is idempotent and does not touch any other member's
  copy; unstarring a message that is not starred is a no-op. A deleted,
  view-once, encrypted or non-message row (system, call, story reply) is `400`
  (`Deleted messages cannot be starred`, `View-once messages cannot be starred`,
  `Encrypted messages cannot be starred`, `This message cannot be starred`).
  A missing, hidden or foreign message is `404` (`Message not found`); a
  malformed body is `400`. A star change reaches only the caller's own tabs as
  the socket event `message:starred` `{ messageId, conversationId, starred }`.
  Conversation-room `message:new` and `message:update` events always carry
  `starred: false`, so one member's star never leaks to another.
- `GET /v1/messages/starred?limit=&cursor=` answers
  `{ items: StarredMessageDTO[], hasMore, nextCursor }`, newest star first.
  `limit` is 1–100 (default 20); pass `nextCursor` back for the next page.
  `StarredMessageDTO` is `{ message, conversationId, conversationName,
  conversationType, starredAt }`, where `conversationName` is the group title,
  the other person's display name, or `Saved messages`. The list leaves out
  tombstones, view-once, encrypted, system, call and story-reply messages,
  messages hidden with delete-for-me, messages in chats the caller left, and
  senders the caller blocked (the same rules as the pinned list).
- `POST /v1/conversations/saved` opens the caller's private "Saved messages"
  chat and answers `{ conversation }`: `201` the first time (one new chat),
  `200` after that. A per-account database lock makes a double tap return the
  same chat. The chat is `type: DIRECT`, has only the caller as a participant,
  is titled `Saved messages`, and has `saved: true`, `peer: null` and
  `participants.length === 1`. The account can send notes, files, replies,
  forwards, edits and reactions there like any chat; search finds them; no
  unread badge or read receipt is created because the sender is the only
  member; `POST /v1/calls` on it is `400` (`There is nobody else in this
  conversation to call`). Creating a direct chat with yourself through
  `POST /v1/conversations` is still refused. The chat appears in
  `GET /v1/conversations` like any other chat; the web client shows it as one
  fixed **Saved messages** row at the top of the list instead of twice.

---

## Link previews (WP-F F4)

`MessageDTO` now carries `linkPreviews: LinkPreviewDTO[]`, and the web client
renders plain `http(s)` links in message text as external anchors (new tab,
`noopener noreferrer nofollow`). `LinkPreviewDTO` is `{ id, url, title,
 description, siteName, imageUrl }`; `imageUrl` is a signed
`/v1/link-previews/:id/image?token=...` URL or `null`. The list is empty for
messages without links, tombstones, and blocked senders (masked messages).

- Server fetch: when a plain `TEXT` message is sent, edited or forwarded, the
  server extracts up to 3 unique links and fetches their metadata in the
  background (`LINK_PREVIEWS`, on outside tests; set `false` to turn it off).
  The fetcher is SSRF-safe (see [SECURITY.md](SECURITY.md)). A missing title,
  description and image is stored as a failed fetch, not as a card. When
  previews are added, the whole chat gets `message:update` with the refreshed
  message (`starred: false` as always on room events). Failures are silent:
  the client just shows the link.
- Cache: results are kept by URL in `link_preview_cache`. A successful fetch
  is reused for 7 days and a failed one is retried after 1 hour. The copied
  image lives in storage under `link-previews/<id>.<ext>`; a message row points
  at it, so readers never contact the linked site.
- `DELETE /v1/messages/:id/link-preview` removes the preview cards from the
  caller's own message and answers `{ message }` with `linkPreviews: []`. The
  rows are kept with `removedAt` set and are filtered out of every DTO, so a
  preview never comes back for that message. A non-sender gets `403` (`Only the
  sender can remove a link preview`); an outsider or missing message gets
  `404`; a deleted message gets `400` (`Deleted messages have no link
  previews`). The chat gets `message:update`. Editing a message deletes its old
  previews and fetches the new links.
- `GET /v1/link-previews/:id/image?token=` streams the copied image (PNG, JPEG,
  GIF or WebP) with `nosniff` and a sandbox CSP. The token is an HMAC valid for
  `MEDIA_URL_TTL_SECONDS` (default 1 hour), like media links. A bad or missing
  token is `401`; a removed preview, a tombstoned message or a missing row is
  `404`.

---

## Sessions and immediate revocation (H4)

Every access token carries the account's `tokenVersion` in its `tv` claim.
Every authenticated HTTP request and every socket handshake reads the account
and compares that value:

- An account with a stale `tv` gets `401` with `Session ended, please sign in
  again`; refresh is then refused too.
- A banned account gets `403` with `This account is suspended`, and socket
  handshakes are refused with `unauthorized`.
- A socket handshake for a deleted account is refused with `unauthorized`.

These actions bump `tokenVersion` and close every live socket of the account
across `/chat`, `/presence` and `/signaling` at once. Each socket receives
`session:revoked` with `{ reason: 'banned' | 'password_reset' |
'signed_out_all' }` just before the server closes it. A reconnect with the old
access token fails with `unauthorized`.

```
DELETE /v1/users/me/sessions
```

Signs the account out everywhere, including the device that asked. It revokes
every refresh session, bumps `tokenVersion` and answers
`{ revoked: true, count }`, where `count` is the number of live sessions that
were revoked. The access token that made the request stops working at once, so
the client must call this last and then clear its local session.

`DELETE /v1/users/me/sessions/:id` still revokes one other device's refresh
session only; see [KNOWN-GAPS.md](KNOWN-GAPS.md) for what stays live until the
access token expires. `POST /v1/auth/reset-password` bumps the version as well
and returns the new session's access token after the bump.

Migration `20261227000000_user_token_version` adds `users.tokenVersion` with a
default of `0`; existing rows get `0` and no backup is needed for the column
itself. Tokens issued before this change have no `tv` claim and count as `0`.

---

## Offline queue and reconnect (H5)

`clientId` is the message idempotency key. `POST /v1/conversations/:id/messages`
and the socket `message:send` event accept the same payload. The first send
creates one row; a replay from the same account returns that stored message
(`200` on REST, `{ ok: true, message }` on the socket) without a second row, a
second live broadcast or a second push. The replay is answered before
attachment checks run, so an offline media send can be retried after its first
copy already claimed the attachment. A different account using the same
`(conversationId, clientId)` pair gets `409` with `That client id is already in
use`.

The web client keeps every unsent send in `voidlink:queue:<userId>` in local
storage, one entry per `clientId`, with the full input: type, body, reply id,
attachment ids, view-once flag and encryption flag. Old text-only entries read
as `TEXT` with no attachments. A send is queued even when the socket looks
connected, then the queue flushes in order:

- One `message:send` is in flight at a time; the next item waits for its ack.
- A successful ack removes that item and replaces the temporary bubble.
- An explicit refusal (`{ ok: false }`) removes the item, keeps the bubble and
  shows the error with Retry; Retry puts the same `clientId` back in its place.
- No ack within 8 seconds leaves the item at the front. It is retried on the
  next reconnect, Retry click or reload; the server dedupe makes that safe.
- Media messages wait for their upload to finish before they enter the queue.
  Failed composer uploads stay in the composer with Retry and Remove.

On reconnect the client refreshes `GET /v1/conversations` for unread counts and
last messages, flushes the queue, and catches up the open thread by paging
`after=<newest seq>` up to 10 pages before marking it read. If the catch-up
fails, the unread count stays and the thread's inline Retry remains.

The socket uses exponential backoff with jitter: 1 second first delay, doubled
up to a 30-second cap, factor 0.5, unlimited attempts. While disconnected the
header, chat list and composer show `You are offline` when the browser is
offline, or `Reconnecting…` while the socket is trying to come back.

---

## Host health (H6)

```
GET /v1/admin/health   (admin only, read-only)
```

Answers `{ health }` for the Admin screen's Host health card. A guest gets
`401`; a signed-in non-admin gets `403`. The route changes nothing. Like every `/v1/admin/*` route it counts against
the admin limit (60 actions per minute per admin account; the auth, search,
upload and call limits are listed in [SECURITY.md](SECURITY.md)). Checks run
in parallel with a 2.5 second timeout each, and one failed probe never fails
the whole request:

- `api`: `{ ok: true, uptimeSeconds }`.
- `database`: `{ ok, latencyMs, error? }` from `SELECT 1`.
- `storage`: `{ ok, latencyMs, error? }` from a bucket `HeadBucket` call.
- `livekit`: `{ configured, ok, latencyMs, error? }` probing
  `LIVEKIT_HEALTH_URL` (compose sets `http://livekit:7880`), or the host from
  `LIVEKIT_URL` when that variable is empty. Any HTTP answer below 500 is ok.
- `coturn`: `{ configured, ok, latencyMs, error? }` from a TCP connect to
  `COTURN_HEALTH_HOST` and `COTURN_HEALTH_PORT` (compose sets `coturn:3478`), or
  the host and port of the first entry in `TURN_URL`.
- `disk`: `{ ok, path, totalBytes, usedBytes, freeBytes, usedPercent,
  warnAtPercent }` from `statfs` on `DISK_PATH` (default `/`). `ok` is false at
  or above `DISK_WARN_PERCENT` (default `85`, composer sets `85`).
- `backup`: `{ ok, dir, newestAt, ageHours, maxAgeHours }` from the newest
  `voidlink-db-*.dump` in `BACKUP_DIR` (default `backups`, mounted read-only at
  `/app/backups` in compose). `ok` is false when no dump exists or the newest is
  older than `BACKUP_MAX_AGE_HOURS` (default and compose value `48`).

`status` is `down` when the database or storage check fails, `warn` when the
disk is at or above its threshold, the backup is missing or stale, or a
configured LiveKit or coturn probe fails, and `ok` otherwise. An unconfigured
LiveKit or coturn check is `{ configured: false, ok: null, latencyMs: null }`
and does not lower the status. Error text is cut to 200 characters.

## Storage and cleanup tools (WP-F F5)

```
GET  /v1/admin/storage                  (admin only, read-only)
POST /v1/admin/storage/cleanup/preview  (admin only, dry run)
POST /v1/admin/storage/cleanup          (admin only, deletes with confirm)
```

All three need an admin: a guest gets `401`, a signed-in non-admin gets `403`,
and each counts against the admin limit (60 actions per minute per admin
account).

- `GET /v1/admin/storage` answers `{ storage }`:
  - `total`: `{ attachments, bytes }` for attachment rows with `purgedAt: null`.
    Bytes are the sizes recorded in the database. Thumbnails, video conversions
    and link-preview images are in S3 too, but their size is not recorded, so
    they are not counted. Purged rows stay in the table as tombstones and are
    not counted.
  - `users`: up to 20 accounts with the most bytes: `{ userId, username,
    displayName, fileCount, bytes }`. The owner is the uploader, or the sender
    of the message when there is no upload row; a missing account is `null`.
  - `largest`: up to 20 attachments, biggest first: `{ id, kind, mimeType,
    sizeBytes, createdAt, viewOnce, owner: { id, username, displayName } | null }`.
  - `disk`: the host disk reading on `DISK_PATH` with the same shape as the
    health card (`{ ok, path, totalBytes, usedBytes, freeBytes, usedPercent,
    warnAtPercent }`), or `null` when the path cannot be read. `ok` is false at
    or above `DISK_WARN_PERCENT` (default `85`).
  - `generatedAt`: ISO time.
- `POST /v1/admin/storage/cleanup/preview` takes `{ olderThanDays }` (1–3650,
  default 30) and answers `{ preview: { olderThanDays, cutoff, attachments,
  bytes } }`. It counts attachments created at or before `cutoff` with
  `purgedAt: null` whose message is not pinned. It deletes nothing.
- `POST /v1/admin/storage/cleanup` takes `{ olderThanDays, confirm: true }`.
  Without `confirm: true` it answers `400`. It removes the stored objects
  (original, thumbnail, transcode) and sets `purgedAt` on each old attachment,
  in batches of 100 up to 20 batches per call. Pinned messages are kept. The
  row stays, so the message stays in the chat but its media URL is `null` and
  the media route answers `404`. Answers `{ result: { olderThanDays, cutoff,
  removed, bytes, failures, remaining } }`; when `remaining` is above zero,
  run it again. A failed object stays for the next run. Each run that changed
  something (or had failures) writes a `DELETE_OLD_MEDIA` row in the
  moderation log with `targetUserId: null` and metadata `{ olderThanDays,
  cutoff, removed, bytes, failures, remaining }`. The
  `20270102010000_storage_cleanup` migration only adds the
  `DELETE_OLD_MEDIA` enum value; no data is moved. Run `scripts/backup.sh`
  before updating anyway.

---

## Data export (WP-F F6)

```
POST /v1/users/me/export             (signed-in account, 5 per hour per account)
GET  /v1/exports/:userId?token=...   (signed link, valid for 1 hour)
```

- `POST /v1/users/me/export` builds a zip for the caller and answers `{ data:
  { url, fileName, sizeBytes, expiresAt } }`. One export per account runs at a
  time: a second request while the first is still building answers `409`
  (`CONFLICT`). A new export overwrites the previous zip and gets a new link.
  The limit is 5 exports per hour per account (`429` with `RATE_LIMITED`).
- The zip holds four files: `README.txt`, `profile.json` (account profile and
  settings), `chats.json` (each chat the caller is still in, oldest message
  first, with sender, text, type and attachment metadata), and `media.json` (a
  list of media the caller can see: id, chat, message, kind, MIME type, size
  and date; the media files are not included).
- Left out: messages deleted for everyone, messages hidden with "delete for
  me", messages from accounts the caller blocked, view-once media already
  opened, purged media, chats the caller left, and earlier message rows past
  the newest 50,000. Passwords, recovery codes and session tokens are never
  in the export.
- `GET /v1/exports/:userId?token=...` streams the zip with `Content-Type:
  application/zip`, `Content-Disposition: attachment` and `Cache-Control:
  private, no-store`. A bad, missing or expired token answers `401`; a missing
  zip (already removed or never made) answers `404`. The token is an HMAC
  signed for the account id and the expiry time, like a media link.
- The server deletes the zip one hour after it is built. If the API restarts
  before that, the private bucket copy stays until the account exports again
  (the key is fixed per account) or an admin removes it.

---

## Quality-of-life items (WP-F F7)

```
POST /v1/conversations/:id/unread   { unread: true | false }
```

- Marks a chat unread for the caller only. The caller's `unreadCount` for that
  chat is at least 1 until the chat is read again (`POST
  /v1/conversations/:id/read` or the `message:read` socket event), which clears
  the flag. A chat that already has unread messages keeps its real count. The
  answer is `{ conversation }` and a `conversation:update` goes to the caller's
  other tabs. A guest gets `401`, a non-participant `403`, and a body without a
  boolean `unread` answers `400`.
- Migration `20270102020000_marked_unread` adds `participants.markedUnread`
  (boolean, default false); it keeps all data. Run `scripts/backup.sh` before
  updating anyway.
- The other F7 items are client-side and local to the device: a "first unread"
  divider and **Jump to first unread** button in a chat that opens with unread
  messages, the signed-in person's `@mention` chipped in group chats, a
  per-chat accent and wallpaper (Chat details → **Chat look**), a saved draft
  per chat in the composer, and a **Keyboard shortcuts** dialog opened with
  `?` on a computer. No API calls and no new server storage for those.
