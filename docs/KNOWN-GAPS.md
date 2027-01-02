# Known gaps

Short list of what a phase left out on purpose, so the final review sees it.

## Real-device run

Not run on two real devices yet. The owner has run the stack on a Linux laptop
(Docker 29, Compose v5, Node 22, Tailscale) using the browser on that machine,
but not with a phone, a second person, calls, phone voice notes or push. Run
`node scripts/real-device-test.mjs https://<host>` on the tailnet; it replaces
this section with the dated automatic and checklist results.

## Invite-only sign-up (WP-F F1)

- New accounts need an admin-made invite code in production (`INVITE_ONLY`
  defaults on there; off in development and tests). The Admin screen has a
  **Sign-up invites** panel to create codes (uses 1–500, default 1 one-time;
  expiry 1–90 days, default 7), list them with state/uses/expiry, copy the code
  or the share link `https://<host>/?invite=<code>`, and revoke them. The
  registration form has an **Invite code** field, opens in register mode from a
  share link, prefills the code and removes the query string from the address
  bar. The field is optional on the client: a blank code is left out of the
  request and the server decides, so the first account on an empty server can
  register through the app and later sign-ups show the server's refusal.
- The gate is on as soon as any account exists: only the very first account on
  an empty database can register without a code, so the owner can make it and
  run `admin:first`. From the second account on, every registration needs an
  unused, unrevoked, unexpired code, even before an admin is promoted.
  Invite-gated sign-ups run one at a time under a database lock, so two
  requests on an empty database cannot both take the first-account exemption.
  The code is spent in the same transaction as the account row, so a race
  cannot reuse the last use and a duplicate username does not burn a code. A
  missing code is refused before the password is hashed. Refusals are `403`
  with a plain message and never echo the code.
- Never logged: the API logger redacts `invite` keys and `?invite=` values;
  revoke uses the row id, not the code; nginx now uses a `log_format` that logs
  `$uri` only, so invite codes and media signatures do not reach access logs.
  The code is stored in plain text in `signup_invites` because admins must be
  able to list and copy it; treat a database dump as secret.
- Rate limit: invite code attempts on register are 10 per minute per client IP
  (only when the gate is on and the request carries a code). It counts refused
  guesses and successful sign-ups. It keeps working on a test server where the
  general auth limit is off.
- Database: one additive migration `20261231000000_signup_invites` creates the
  `signup_invites` table; no existing row changes. Run `scripts/backup.sh`
  before updating anyway. Owner steps are in `docs/OWNER-GUIDE.md` ("Invite a
  friend"); the API is in `docs/API.md`. `scripts/smoke.sh` and
  `scripts/real-device-test.mjs` create accounts, so set `VOIDLINK_INVITE_CODE`
  on an invite-only server (it needs two uses for the real-device test).
- Tests: server `tests/signup-invites.test.ts` covers the gate, missing/unknown
  codes, one-time and limited-use codes, a duplicate account not spending a
  code, expiry, revoke (including twice and unknown id), admin-only routes,
  per-IP brute-force limiting, no echo of the code, and the first-account-only
  bootstrap rule. Logger tests cover invite
  redaction. Web tests cover registration validation (the invite field is not
  required), submitting a blank code without an `inviteCode` key, link prefill
  and URL cleanup, and the admin create/copy/revoke panel. A failed copy (denied
  clipboard or no clipboard support) shows an alert in the panel that says to
  copy by hand; the next successful copy clears it.
- Limits and not checked: no real phone or real clipboard was used (copy was
  checked in jsdom with a mocked clipboard; headless Chromium was not run for
  this package). There is no per-invite email binding and no audit-log entry
  for create/revoke beyond `createdBy` and `revokedAt` in the table. The list
  shows the newest 100 codes. Codes are not rate-limited per code, only per
  client IP. Without `REDIS_URL`, the invite-attempt bucket is in memory per
  API instance.

## Pinned and archived chats (WP-F F2)

- Each account has its own pinned and archived chats, stored on its
  `participants` row (`isPinned`, `isArchived`). No migration: both columns were
  already in the schema. Other members never see your pins or archive.
- Pin: up to 5 per account, pinned chats sort first and show a small pin icon
  in the list. The limit is enforced by one guarded SQL update in a transaction
  under a per-account database lock, so two pins sent at the same moment cannot
  both take the last slot. Archiving clears the pin
  and frees its slot. Pinning an archived chat is refused until it is
  unarchived.
- Archive: hidden from the main list and listed under an **Archived** row at
  the top of the chat list (shown only when at least one chat is archived). The
  web client loads the main list and `GET /v1/conversations?archived=1`
  together, so the row and its count are right from the start. Opening the row
  shows the archived chats; tapping one opens it. **Chat details → Chat** has
  **Pin chat / Unpin chat**, **Archive chat** and **Unarchive chat**. Archiving
  the open chat closes it in that tab. Starting a direct chat again with that
  person unarchives it.
- New message: un-archives the chat for every member who is not muted right now,
  including the sender, and pushes `conversation:update` to each changed
  account. A muted archived chat stays archived; its archived row still updates
  its preview and unread count. Group system messages (member added, left, role
  change) do not unarchive. A forward counts as a new message. Muting a chat
  does not archive it; the two are separate.
- Lists hold at most 60 chats each (main and archived separately), the same cap
  as before. Pins and archives are not in the audit log. There is no "archive
  all" and no setting to show archived chats at the bottom of the main list.
- Tests: server `tests/conversation-pin-archive.test.ts` covers the 5-pin cap
  and slot freeing, six parallel pins keeping the cap, per-account isolation, the archived list via
  `?archived=1`, unarchive, pin-archived refusal, outsider `403`, malformed
  bodies, the `conversation:update` socket event, new-message unarchive for
  sender and recipient, a muted archived chat staying hidden, expiry of the
  mute, starting a direct chat again, and forward. Web tests cover the
  **Archived** row at the top, the pin marker, archived list open/back and tap,
  the store moving chats between lists and sorting pins first, the REST actions
  and error alert, the details panel buttons and 44 px size, and the
  archived-chat lookup in `ChatsScreen`.
- Not checked: no real phone or real browser was used for this package; the
  list, archived view and details panel were checked in jsdom only. Pin
  ordering across two live browsers and the archived list refresh after a
  reconnect were not tried. If only the `?archived=1` request fails during a
  list load, the main list still loads and the Archived row is missing until
  the next load.

## Starred messages and Saved messages (WP-F F3)

- Stars are private and per account, stored in a new `message_stars` table
  (`(messageId, userId)` unique). One additive migration
  `20261231010000_message_stars` adds only that table; no existing row changes.
  Run `scripts/backup.sh` before updating anyway. `MessageDTO.starred` is for
  the viewer; room `message:new` and `message:update` events always carry
  `starred: false`, and the caller's own tabs get `message:starred` instead.
- Star action: the message actions menu has **Star / Unstar** for text, media,
  voice, audio and file messages that are not deleted, encrypted or view-once.
  Success shows a toast with **Undo**; a refused star shows the server message
  under the bubble. A starred bubble shows a small gold star marker. There is
  no star cap and no bulk clear, and the **Starred messages** panel does not
  have an Unstar button: unstar from the message's actions menu.
- Starred view: a **Starred** row at the top of the chat list opens a dialog
  with up to 20 starred messages at a time (Load more pages with `nextCursor`),
  newest star first, each with chat name, sender, time and preview. Tapping one
  closes the dialog and jumps to the message in its chat (even an old page or
  an archived chat). The list hides deleted, view-once, encrypted, hidden,
  blocked-sender and left-chat messages; a deleted-for-everyone message keeps
  its star row in the table but is never listed again. If another tab of the
  same account stars a message while this dialog is already open, it shows on
  the next open or reload.
- Saved messages: **Saved messages** is a fixed row at the top of the chat
  list, above **Archived**. Tapping it opens the caller's private chat with
  themselves and creates it on first use (`POST /v1/conversations/saved`, one
  chat per account under a database lock). It uses the existing `DIRECT`
  conversation type with one participant and the stored title `Saved messages`;
  no schema change beyond `message_stars`. Notes, files, replies, forwards,
  edits and reactions work through the same routes with the same limits and
  storage as any other chat. Search finds saved notes. The saved chat is hidden
  from the normal and archived list renders (one fixed row replaces it), its
  header says **Only you**, its call buttons are hidden (the server refuses a
  call anyway), and its details panel shows a private note and no pin or
  archive buttons. The server still accepts pin/archive API calls for it.
- Tests: server `tests/starred-saved.test.ts` covers one saved chat per
  account (also on a parallel double open), notes, search and refused call in
  the saved chat, private stars, the starred list with chat names, order and
  paging, unstar, outsider `404`, malformed body, tombstones, delete-for-me and
  restore, no `message:starred` leak to another account, and `starred: false`
  on room updates. Web tests cover the actions menu Star/Unstar with Undo and
  errors, the star marker, the store star and saved actions, `applyMessageUpdate`
  keeping the reader's star, the **Starred messages** panel (list, jump, empty,
  error and retry), the **Starred** and **Saved messages** rows, the saved chat
  hidden from the normal list, and the saved chat details panel. Fixtures were
  updated for the new `starred` and `saved` DTO fields.
- Not checked: no real phone or real browser run was done for this package;
  the web UI was checked in jsdom only. A real file upload into Saved messages
  was not tried (it uses the same upload and send path as any chat). Star
  sync across two live browser tabs was not tried; only the socket event to
  the account's own room is in the server test.

## Link previews (WP-F F4)

- Each plain `TEXT` message shows up to 3 links as anchors (new tab, no opener
  or referrer) with a card under the text: copied image, site name, title and
  description. Only `http`/`https` links without a user name or password
  become links; other schemes stay plain text. A tombstone, a hidden message
  and a blocked sender's collapsed message never show a card.
- The server fetches previews in the background after send, edit and forward.
  `LINK_PREVIEWS` turns it off (off by default in tests only). A link with no
  usable title, description or image stores nothing: the client shows the
  link alone, with no explanation of why there is no card.
- Safety: only `http`/`https`; DNS resolved and every answer checked against
  loopback, private, link-local (including 169.254.169.254), carrier-grade NAT
  and Tailscale `100.64.0.0/10`, unique-local, multicast, documentation,
  IPv4-mapped, NAT64, Teredo and 6to4; at most 3 redirects, each checked and
  resolved again; socket pinned to the checked address; 6-second deadline;
  256 KiB HTML and 2 MiB image caps; no cookies; only 2xx HTML and real
  PNG/JPEG/GIF/WebP images by header and magic bytes. The HTML reader is a
  small regular-expression parser for Open Graph and simple fallback tags. It
  does not run scripts, so a JavaScript-rendered page shows whatever is in the
  raw HTML (often just the site name or nothing). Pages that are not UTF-8 may
  show garbled characters; there is no charset conversion. Only the first
  three unique links in a message are previewed.
- Cache and images: `link_preview_cache` keeps a URL for 7 days on success and
  retries a failed one after 1 hour. Copied images sit in the media bucket
  under `link-previews/`; nothing deletes old cache rows or copied images yet
  (the media sweep does not touch them), so this folder grows slowly. Preview
  image URLs are signed for `MEDIA_URL_TTL_SECONDS` (1 hour by default) and
  have no refresh endpoint: an image that is still on screen after that time
  fails to load until the thread is reloaded or the message is updated.
- Sender removal: the message actions menu has **Remove link preview** only on
  the sender's own plain `TEXT` message that has at least one card. It hides
  the cards for everyone (the link text stays clickable) and never refetches
  for that message. It is not a global block: the same site's link in another
  message is still previewed, the cache row and copied image are kept, and an
  edit that puts the link back fetches it again. Deleting for everyone also
  drops the previews.
- Privacy and trust: readers never contact the linked site because the server
  copies the image. The server does fetch on send, so the linked site sees the
  server's address and that the URL was previewed. There is no per-account or
  admin switch besides `LINK_PREVIEWS` to disable all fetching. Encrypted
  messages get no previews. The image route uses a bearer-style signed URL (the
  same model as media); anyone holding the URL can fetch it until it expires
  or the preview is removed.
- Database: migration `20270102000000_link_previews` is additive except that
  it drops the unused unique index on `link_previews.url` and adds a unique
  `(messageId, url)` index; existing rows (if any) are kept. Run
  `scripts/backup.sh` before updating anyway.
- Tests: server `tests/link-previews.test.ts` covers the blocked and allowed
  address ranges, other schemes, credentials, overlong links, DNS answers that
  are private, mixed, tailnet or metadata, redirect re-checks (private, tailnet,
  file, too many), non-HTML and error replies, metadata fallbacks and entity
  decoding, bad and `javascript:` images, the real transport size cap, deadline
  and missing cookie headers, adding previews with `message:update`, URL cache
  reuse, sender-only removal, removed-preview image `404`s and bad tokens,
  failed-fetch caching, edit clearing and forward cache reuse, blocked-sender
  masking and image token checks. Web tests cover link extraction and position
  trimming, scheme refusal, at most 3 unique links, safe anchors in message
  text, the card with image/site/title/description, no card on tombstones or
  blocked senders, the sender-only menu item and its error toast.
- Not checked: no real browser, phone or second account was used for this
  package; the cards and menu were checked in jsdom only and no real page was
  previewed against a live site. The image route was not run against real S3
  here (only its token and `404` paths are tested). DNS pinning and redirect
  re-checks are covered with a fake resolver and transport plus a local HTTP
  server for the transport limits, not on a real host or network. There is no
  independent security review or fuzzing of the HTML parser.

## Storage and cleanup tools (WP-F F5)

- The Admin screen has a **Storage** panel: chat-media total (`GET
  /v1/admin/storage`), top 20 accounts by bytes, the 20 largest files (kind,
  owner, date, size, view once), the host disk reading on `DISK_PATH` with a
  warning banner at or above `DISK_WARN_PERCENT` (default 85%), and a two-step
  old-media cleanup (count with `POST .../cleanup/preview`, then delete with
  `POST .../cleanup` and `confirm: true`).
- The numbers count attachment sizes recorded in the database only.
  Thumbnails, video conversions (MP3/AAC transcodes), story media not attached
  to messages, link-preview images and cached link-preview rows are also in S3
  but have no recorded size, so they are not in the totals and the cleanup
  does not remove them. Free disk space is the API container's view of
  `DISK_PATH`; it may differ from `df` on the host. If the path cannot be read
  the panel says so instead of showing a number.
- The cleanup keeps pinned messages. For a purged attachment the message keeps
  its text, but the chat has no "media removed" placeholder: photos and videos
  simply stop rendering, and files lose their download link (the existing
  purged-media behaviour, shared with the view-once and delete-for-everyone
  sweep). The cleanup handles up to 2,000 attachments per call (20 batches of
  100) and reports `remaining`; run it again for the rest. A failed object
  stays for the next run, and the result counts it. There is no undo; backups
  made before the cleanup still hold the objects.
- Every run that removes a file or has a failure adds a `DELETE_OLD_MEDIA`
  moderation-log row with no target account. The Admin account lookup lists
  actions by target account only, so it does not show these rows; the server
  log records the run too, without file names or message text.
- The migration `20270102010000_storage_cleanup` only adds the
  `DELETE_OLD_MEDIA` value to `ModerationActionType`; it keeps all data. Run
  `scripts/backup.sh` before updating anyway.
- Tested against the dev database with an embedded S3 server: admin-only
  guards, the report, the disk threshold with an injected reading, preview
  validation, confirm validation, old normal media purged (S3 object and
  thumbnail gone, row tombstoned, message URL `null`), pinned and fresh media
  kept, the moderation-log row, the reload and a second run that removes
  nothing. The Admin Storage panel (warning banner, lists, count, confirm
  dialog, result, error with retry, stale preview cleared) is tested in jsdom
  only and was not viewed in a real browser or on a phone. Real disk pressure,
  a large media table and S3/MinIO delete behaviour with the production bucket
  were not run.

## Data export (WP-F F6)

- Settings → Privacy has **Download my data**. The server builds one zip with
  `profile.json` (profile and settings), `chats.json` (chats and visible
  messages), `media.json` (media metadata) and `README.txt`, stores it in the
  private media bucket and returns a signed link that works for 1 hour. The
  media files themselves are not in the zip, only the list.
- The export leaves out messages deleted for everyone, messages hidden with
  "delete for me", messages and media from accounts the caller blocked,
  view-once media already opened, purged media, chats the account has left,
  and earlier message rows past the newest 50,000. It also leaves out stories,
  calls, contacts and starred-message rows.
- One export per account runs at a time (in-process lock) and 5 per hour
  (rate limit in memory, or in Redis when `REDIS_URL` is set). The lock does
  not span several API instances, which the single-laptop setup does not run.
- The zip is deleted one hour after it is built by a timer. If the API
  restarts first, the file stays in the private bucket until that account
  exports again (same key) or an admin removes it; the F5 cleanup tool does
  not remove export files. A big account builds a larger zip in memory; that
  was not tried with a very large history.
- Tested against the dev database with an embedded S3 server: the 401 guards,
  the one-hour link and expiry, the zip entries and their content, hidden and
  deleted messages left out, another account's chats left out, one export at
  a time (service level), a missing file (404) and the 5-per-hour limit. The
  Settings → Privacy button and link are tested in jsdom only and were not
  viewed in a real browser or on a phone. A real browser download of the zip
  (save dialog, file opens in an archive tool) and a large real history were
  not run.

## Quality-of-life items (WP-F F7)

- **Mark as unread**: Chat details → **Mark as unread** marks the chat for that
  account and returns to the list, where the badge shows at least 1. Reading
  the chat clears it. The flag is in the new `participants.markedUnread`
  column (`20270102020000_marked_unread`, additive; back up first). Other
  devices see the badge after the next list load or `conversation:update`.
- **Jump to first unread**: a chat opened with unread messages shows a "N new
  messages" divider before the last N incoming messages and a **Jump to first
  unread** button; it scrolls to the divider and then disappears. The divider
  is a best guess from the unread count at open: it cannot tell exactly which
  messages were unread if the count changed in another tab, and it does not
  persist after you leave the chat.
- **Mention chip**: in group chats only, your own `@username` gets a gold chip
  in message text. Other people's mentions stay gold text. Direct chats do not
  chip mentions.
- **Chat look**: per-chat accent and wallpaper are saved on this device only
  (`localStorage`), not on the account, so they do not follow you to another
  device or browser. The wallpaper patterns are CSS gradients over theme
  tokens; they were not checked on a real phone, and translucent patterns may
  look different on low-contrast or low-power screens.
- **Drafts**: the composer keeps unsent text per chat on this device
  (`localStorage`, up to 4,000 characters). Drafts do not sync across devices
  and are not encrypted. Starting an edit shows the message text, not the
  draft; Cancel puts the draft back. The `participants.draft` column stays
  unused.
- **Shortcuts help**: the `?` dialog lists the keys the web app really listens
  for (Enter send, Shift+Enter new line, arrows in mentions/actions, Esc,
  Tab). It is desktop-only (a phone has no `?` key) and there is no on-screen
  button for it yet.
- Tested against the dev database (mark-unread route, guards, badge and read
  clear; `20270102020000_marked_unread` applied) and in jsdom (store action,
  details panel buttons, divider and jump, mention chip, drafts, chat look,
  shortcuts dialog). None of the F7 UI was viewed in a real browser or on a
  phone; the wallpaper and accent in both themes still need a visual check.

## WP-P7 full re-capture and real-phone script

- All app screens were re-captured in headless Chromium on 2026-12-29 at the 8
  audit sizes plus the 1536 px `laptop-wide` size: 320 shots with the same
  `<size>__<screen>.jpg` names as `before/`. 0 capture errors, 0 horizontal
  overflow and 0 text under 12 px in the DOM probe. Details are in
  `docs/POLISH-AUDIT.md` ("WP-P7 full re-capture").
- Still headless only: call states are set in the stores (no ICE candidates or
  LiveKit here), the install card is a simulated event, the keyboard shot uses
  a stub `visualViewport`, and the set has no media bubbles, story viewer or
  shared-media items (no S3 bucket or seeded story in this run).
- The 10-step real-phone test script is in `docs/POLISH-AUDIT.md`. All 10 steps
  are recorded NOT RUN. It covers the on-screen keyboard, notch and home bar,
  installed mode, touch long-press and slide gestures, a real microphone and
  camera, calls between two phones, offline send and push with the app closed.
- `phone-small__message-sheet.jpg` was replaced by
  `phone-small__message-menu.jpg` from the same sheet.

## Light theme (WP-L L1–L4)

- L1 adds the Dawn light tokens in `apps/web/src/styles/tokens.css`, the component
  overrides in `src/styles/light.css`, and the Light / Dark / Match my device choice
  in Settings → Appearance. The choice is stored per device in `voidlink:theme`;
  there is no API or database change. `public/theme-init.js` applies it before first
  paint without an inline script, so the production CSP is unchanged.
- The contrast test now runs both themes on all four surfaces and checks the primary
  and gold gradients. Two light colours were deepened from the L0 preview so every
  token passes on every surface: `--ember` `#C73E0B → #B5370A` and `--gem-crimson`
  `#C42E4A → #BD2944`. The dark gold gradient start moved `#8A6E14 → #A17F18` so dark
  button text reaches 4.5:1 on it.
- `text-bone/55…/90` utilities now compile in both themes (RGB channel token); the
  light theme maps them to passing lavender greys, and High contrast still lifts them
  to full text. This also makes the dark utility shades apply where they were silently
  dropped before.
- L1–L2 browser audit at 360×740 and 1280×800 in both themes (130 captures,
  headless Chromium): 0 page errors, 0 dark surfaces and 0 low-contrast text in
  the light theme, 0 horizontal overflow, 0 clipped controls, 0 text under 12 px.
  The audit is in `docs/POLISH-AUDIT.md`; its shots are in
  `docs/polish/light/audit/`.
- Fixed from the audit and L2: Media filter chip "All" was 4.37:1; light
  `--tint-purple` is now 6% and the active-chip label is `#6B520A` (tested on all
  four surfaces). StoryViewer now uses `--void-black`, `--story-*` stage gradients,
  `.story-caption` and `--panel-raised` instead of dark-only fills; Lightbox uses
  `--viewer-scrim`; StoryComposer's unselected swatch ring uses the hairline token.
  The remaining dark utility fills (`#0B0710`, `#090510`, `#05030A`) also map to
  light panels. Toasts, install card, call screens and the forms were already light
  and are covered by the audit and L4 sets.
- PDF files have no in-app preview: `FileRow` opens the signed file in a new tab and
  uses token fills; it was reviewed by code, not with a seeded PDF in the browser.
- L4: the full two-theme re-capture is in `docs/polish/light/` at 360, 390, 430, 768,
  1024, 1280 and 1920 px, including welcome, empty chat list, lightbox, story
  composer and story viewer. Counts and method are in `docs/POLISH-AUDIT.md`.
- The manifest and the installed splash now follow the theme. `theme-init.js`
  runs before first paint and `applyTheme` updates the page when the theme
  changes: light uses `/manifest-light.webmanifest` with Dawn `background_color`
  and `theme_color` (`#f6f2fb`) and the iOS status-bar style `default`; dark uses
  `/manifest.webmanifest` with `#05030a` and `black`. The installed splash follows
  the theme the page last loaded with (or the device setting for Match my
  device), not a change made while the app is closed. iOS has no splash colour
  control, and the splash was not seen on a real phone.
- All browser checks were headless Chromium, not a real phone; call states were
  set in the stores, the install card came from a simulated event and the keyboard
  shot used a stub `visualViewport`. Story data was one own text story plus one
  seeded photo and voice note; no image/video story and no multi-user story views.
- Fixed after the L4 probe: the Shared media voice note's "Playback speed 1x"
  button no longer clips at 1920 px. `VoiceNote` now has a 300 px base width
  capped by its container (`max-w-full min-w-0`), and the waveform can shrink
  (`min-w-0 overflow-hidden` with 1 px minimum bars), so the row fits the 232 px
  inner width of the 320 px Shared media panel as well as the chat thread and the
  Media gallery. The 74 desktop screen JPEGs in `docs/polish/light/` (37 screens
  in both themes at 1920 px) were re-captured after the fix: 0 errors, 0 clipped
  controls, 0 overflow and 0 text under 12 px. Covered by typecheck and the web
  tests; not checked on a real phone.
- `docs/polish/light-preview/` is the L0 review set and stays untracked; the L4
  set in `docs/polish/light/` is the committed record.

## Dependencies (1.3)

`npm audit --omit=dev` now reports 0 vulnerabilities. The fixes are:

- `zod` 3.23.8 to 4.6.7. The schemas are still written in the zod 4
  compatibility style; no validation rule or error shape was changed on
  purpose, and no separate zod 4 migration test was added.
- Prisma 6.19.3 to 7.10.1, with `@prisma/adapter-pg` 7.10.1. See the Prisma 7
  section below for the migration details.
- `ws` 8.23.0 (through `engine.io-client@6.6.9`).
- Two npm `overrides` keep the Prisma 7.10.1 CLI chain clear: `effect` 3.22.1
  (it pins 3.20.0) and `mysql2` 3.25.0 (it pins 3.24.4). The app uses
  PostgreSQL, so `mysql2` is only part of Prisma Studio's CLI install. These
  versions are outside Prisma's exact pins; `prisma generate`, `prisma migrate
  deploy`, `prisma validate` and the server tests pass with them. Remove the
  overrides when Prisma ships a 7.x release with the fixes, or move to Prisma 8.
- Development tools were also updated: `vitest` 5.1.2, `vite` 8.4.6,
  `@vitejs/plugin-react` 6.4.0, and the local S3 stub now uses
  `@20minutes/s3rver` 4.0.4 with a `koa` 3.3.1 override. `npm audit` with and
  without `--omit=dev` reports 0 vulnerabilities. See the Dev-tool upgrades
  section below.

## Dev-tool upgrades

- `vitest` 5.1.2 and `vite` 8.4.6 are installed in the web app. Vite 8 builds
  with Rolldown; `vite.config.ts` now returns chunk names from a `manualChunks`
  function. One sound test mock changed from an arrow function to a function
  because Vitest 5 requires `function` or `class` for constructor mocks.
- The local S3 stub moved from `s3rver` 3.7.1 to the maintained fork
  `@20minutes/s3rver` 4.0.4. It is a root dev dependency so the npm overrides
  apply, and all imports and the type declaration use the new package name.
  The repository Node minimum is now 22.12 because Vitest 5 needs it; the API
  image still uses Node 22.
- `@20minutes/s3rver` 4.0.4 asks for Koa `^2.16.4`. An npm override uses Koa
  3.3.1 to clear the low Koa advisory. `@koa/router` stays at 13.1.1 because
  15.7.2 changes wildcard route syntax and breaks the S3 stub's
  `/:bucket/:key*` route. `npm install` warns that 13.1.1 is deprecated for a
  security fix, but `npm audit` reports 0. This router is used only by the
  development S3 stub, not by the app or the production image.
- Not checked on a real host or production image: this package changes only
  development and test tools. The web tests, server tests, media verification,
  web build, production-defaults guard and the 12 non-call Playwright tests
  (run after these upgrades) cover it.

## Prisma 7 upgrade

- The schema uses the `prisma-client` generator and writes to
  `apps/server/src/generated/prisma`, which is ignored by Git. A fresh checkout
  must run `npx prisma generate` after install; `npm run verify` and the API
  image do this. The runtime creates clients with `@prisma/adapter-pg` and the
  old `datasources` option is gone.
- `prisma.config.ts` at the repository root holds the schema path, migrations
  path and `DATABASE_URL`. Prisma 7 does not load `.env` files itself, so run
  CLI commands with `DATABASE_URL` set in the environment. Commands run from
  `apps/server` or `apps/web` pass `--config ../../prisma.config.ts`. The API
  image now copies `prisma.config.ts`; `scripts/check-prod-defaults.mjs` guards
  that copy.
- The dev database was empty, so the 13 migrations were applied from scratch
  with `prisma migrate deploy`; a query through the new adapter worked and the
  server tests passed (233/233). The connection pool now uses the `pg` driver's
  defaults instead of Prisma 6's pool settings; pool size and connect timeout
  were not measured. One `pg` deprecation warning about overlapping
  `client.query()` calls appeared during the concurrent call-race test; the
  test passed.
- The Playwright browser suite ran from `apps/web` with the new Prisma 7
  client: 12 of 16 tests passed. The sign-in helper and Calls heading selector
  were updated from old themed labels to the current UI. The 4 call tests
  (incoming-call accept, video frames, signaling drop, screen share) stayed on
  "Connecting…"; a direct WebRTC probe in this VM gathered 0 ICE candidates, so
  those call tests still need a real host or browser with a working network
  interface. The run also needed Chromium system libraries unpacked into a
  temporary local folder because `sudo` is blocked in this VM; no project
  dependency was changed for that.
- Not run after this upgrade: a real Docker image build or container start,
  `scripts/restore.sh` on a real host, and `smoke-realtime` against a live API.
  The updated `db:seed` and `admin:first` scripts ran against the dev database.
  The updated commands, image copy and adapter wiring are covered by
  typechecks, `prisma validate`, migration, the server tests, the
  production-defaults guard, and the non-call Playwright tests.
- Prisma 8.0.1 also clears the audit, but it replaces the client and schema
  tooling with its own ORM packages. That migration is much larger and was not
  attempted here.

## Shared media panel (1.1)

- The panel loads shared media newest first in pages of 60 from
  `GET /v1/conversations/:id/media`. Older items load with the opaque
  `nextCursor`; `limit=1..60` is accepted. A failed older page shows a retry
  and keeps the items already on screen.
- Photos, videos, voice notes, files and view-once photos and videos are
  listed. Purged media, media on messages deleted for everyone, media hidden
  for you and media from a blocked sender do not appear.
- View-once tiles have no URL or thumbnail. Tapping one calls
  `POST /v1/attachments/:id/view` and opens the one-time link in the same
  lightbox. Closing marks the tile opened once and it cannot be reopened; the
  row stays visible until the media sweep purges it. If another tab burns it
  first, tapping shows an error and the tile clears on the next refresh.
- Voice notes play inline; photos, videos and view-once media open in the
  lightbox. Files show as rows with the shared-file label and open in a new
  tab through a fresh signed URL; if the browser blocks the new tab they open
  in the current tab. Their original file name is not shown because the server
  stores no display name.
- The Media dock tab opens a cross-chat gallery from `GET /v1/media/gallery`.
  It shows photos, videos, voice notes, files and view-once media from every
  chat you are still in, newest first in pages of 60 with the same cursor and
  retry behaviour as the panel. Each item shows its chat name; tapping the
  name opens that chat. Purged media, media on messages deleted for everyone,
  media hidden for you and media from a blocked sender do not appear.
- The gallery has type filters (All, Photos, Videos, Voice notes, Files) and a
  search box. Filter and search text go to `GET /v1/media/gallery` with the
  same access checks, so older pages hold only matching items and the cursor
  stays correct. Search matches the chat title, another member's display name
  or the file type text (for example `pdf` or `image`), without case. It does
  not search message text and it cannot search an original file name because
  the server stores no display name. The filter and search reset when the tab
  is reopened; older pages loaded during a visit are not kept across tabs.
- Covered by server integration tests and jsdom tests only; not viewed in a
  real browser.

## Account recovery (WP4b)

- There is no email sender, so a forgotten password is reset with the one-time
  recovery code shown at sign-up. A lost code needs an admin: Admin -> look up
  the account -> New recovery code.
- Accounts made before this change have no code until an admin issues one.
- The new code lives in memory only: a reload before it is saved loses it, and
  an admin must issue another.
- A reset ends every refresh session and now also ends every issued access
  token and live socket at once (H4).
- The reset route shares the auth limit of 10 tries a minute per IP; the admin
  route uses the admin limit of 60 actions a minute per admin account (H7).
- The whole flow was checked in headless Chromium at 360×800 (sign-up code,
  Welcome order, reset, admin-issued code; screenshots 15–19 in
  `docs/usability-test/`). It was not tried on a real phone.

## Token version and sign-out all devices (H4)

- `User.tokenVersion` is checked on every authenticated HTTP request (one
  extra account read per request) and on every socket handshake. A ban, a
  password reset and `DELETE /v1/users/me/sessions` bump it, so old access
  tokens stop at once. Live sockets get `session:revoked` and are then closed
  by the server.
- Signing out a single other device (`DELETE /v1/users/me/sessions/:id`) and
  this device's `POST /v1/auth/logout` revoke only the refresh session. A live
  socket or access token from that device stays valid until the 15-minute
  access token expires. An old refresh-token replay revokes all refresh
  sessions but does not bump the token version either.
- Sign-out-all and single-session revoke do not remove push subscriptions. Only
  a ban deletes them; a device removes its own subscription on normal sign-out.
  A revoked device can still receive pushes until it signs in or push is turned
  off.
- Admin unban is still database-only. After a ban the token version stays
  stale, so the account must sign in again.
- When the web client receives `session:revoked`, it clears local state and
  shows the sign-in screen with "Your session has ended. Sign in again." If
  that event is lost in transit, the socket server has already closed the
  connection and socket.io does not reconnect after a server disconnect; the
  next HTTP 401 also fails refresh, but the tab needs a reload to leave the old
  screen.
- Server tests cover HTTP 401/403, refresh, live socket close and reconnect
  rejection on a dev database. The Settings "Sign out all devices" button and
  the client session-ended handler are jsdom tests only and were not viewed in
  a real browser. No real phone or two-device run was done.

## Offline queue, reconnect and failed uploads (H5)

- A queued message survives reload in `voidlink:queue:<userId>`, but its
  optimistic bubble is not rebuilt from the queue after reload: it appears when
  the replay is acked. The queue stores attachment ids, not attachment preview
  metadata, so a queued media bubble also returns only after the ack.
- The queue waits up to 8 seconds for one ack, then leaves that item at the
  front. It retries on the next reconnect, Retry click or reload; there is no
  timer that retries the same connected socket after a missing ack.
- An explicit refusal removes the queued item and shows the error with Retry.
  That includes the socket send limit of 30 messages a minute: flushing more
  than 30 queued messages quickly can leave later ones failed for manual Retry.
- Reconnect catch-up refreshes the conversation list and the open loaded
  thread (up to 10 pages). Cached threads that are not open are not fetched
  again until opened or reloaded; their unread badge still comes from the list.
  If the catch-up request fails, the open thread is not marked read.
- Failed composer uploads (photos, videos, files) keep Retry and Remove only
  while that chat's composer stays mounted; a reload or chat switch clears the
  list. Retry re-uploads the same file; there is no automatic upload retry or
  backoff. A failed voice upload keeps its preview so Send voice note can be
  pressed again, or Discard drops it.
- Backoff (1 s to 30 s with jitter) and the `Reconnecting…` state are covered
  by jsdom tests with a mocked socket, and the queue/idempotency rules by server
  tests against the dev database. No real phone signal loss, slow network or
  two-device reconnect was tried; the actual socket.io retry timing was not
  measured. The app still has no offline page navigation.

## Host operations (H6)

- **Boot:** every production service has `restart: unless-stopped` and the
  example unit `ops/voidlink-boot.service` (not installed for you) runs
  `scripts/boot.sh` after Docker, Tailscale and the network are up.
  `scripts/boot.sh` runs `prod-compose.sh up -d`, waits up to 180 seconds for
  loopback health, then runs `tailscale-serve.sh`. `scripts/verify-boot.sh`
  checks containers, restart policy, HTTPS health, Serve ports 443/9443/7443
  and Funnel off. Not tried on a real reboot, real systemd or real Tailscale;
  covered by `scripts/ops.test.mjs` with fake commands only. The unit assumes
  the project is at `/opt/voidlink`; edit it if not.
- **Update:** `scripts/update.sh` refuses uncommitted tracked files, backs up,
  tags the current `api` and `web` images, runs `git pull --ff-only`, rebuilds
  and restarts, waits for health, runs `scripts/smoke.sh`, and on failure
  restores the old image tags with `up -d --no-build`. The rollback restores
  images only: Git stays at the new commit and database migrations are not
  undone (the backup is the data fallback). It never edits `.env.production`
  and never runs `generate-secrets.mjs`. It was not run against real Docker,
  the real Compose stack or the real smoke script; the steps and rollback were
  checked with stub commands in `scripts/ops.test.mjs`.
- **Backups:** `scripts/backup.sh` accepts `--offsite=DIR` or
  `OFFSITE_BACKUP_DIR` (also read from `/etc/voidlink/backup.env`) and copies
  the newest dump and media archive there, pruning both sides to 7 (or
  `--keep=N`). The copy is a plain file copy, not encrypted and not verified by
  checksum; the off-machine device or sync service is the owner's trust choice.
  `ops/voidlink-backup.timer` (daily 03:15) and
  `ops/voidlink-restore-test.timer` (first of each month 04:30) are examples,
  not installed. `scripts/status.sh` warns after 2 days using file mtime, and
  warns at 85% disk from `df`. The timer services run as root unless the owner
  adds `User=`; backups are then root-owned. The new-laptop restore steps are
  documented but were not tried on a second laptop. Secrets (`.env.production`
  and the generated call configs) are not part of the backup; the owner must
  keep a separate copy. Restore rollback of applied migrations is not built;
  `restore.sh` only applies pending migrations after loading a dump.
- **Host health:** the Admin Host health card reads
  `GET /v1/admin/health`. It shows API uptime, database and storage latency,
  LiveKit (`http://livekit:7880`) and coturn (`coturn:3478`) probes, disk use on
  `DISK_PATH` (default `/`, measured inside the API container), and the newest
  backup age in `/app/backups` (the host `backups/` folder mounted read-only).
  The disk figure is the container's view of its filesystem; it may differ from
  `df` on the host if Docker uses a separate data root. The backup check needs
  the API container to be running with the bind mount; without it the card
  warns `Missing`.   The API container runs as uid 1000 (`node`); if the host `backups/` folder is
  not readable by that user (for example mode 700 owned by another user), the
  card warns `Missing`. The card is fetched when the Admin screen loads; there
  is no background alerting or optional push to admins. Health unit and
  endpoint tests run against the dev database; the card is a jsdom test only
  and was not viewed in a real browser. Docker log rotation (`json-file`,
  10 MB × 3 per container) is set on all 7 production services but was not
  checked with a real Docker daemon.

## Security pass (H7)

- Auth and reset no longer reveal whether an account exists or is banned:
  unknown names run a dummy hash check, and the ban check runs only after a
  correct password or recovery code. Wrong secret and unknown account give the
  same `401`; a banned account with the right secret gives `403`. Covered by
  `apps/server/tests/security.test.ts` against the dev database; the timing
  equality of the dummy hash was not measured on a real host.
- Rate limits now cover `/auth/refresh`, `/auth/logout`, `/auth/me` (60 per
  minute per IP), every `/v1/admin/*` route including admin recovery codes (60
  per minute per admin account) and upload completion (shared upload bucket).
  The admin and session buckets use the shared Redis store when `REDIS_URL` is
  set; unit tests use a fake Redis. The sign-in limiter stays off in test mode,
  so its real 10-per-minute 429 was not observed in this test run. There is no
  per-username lockout, so a distributed attack can still try passwords.
- Upload completion now sniffs the first 4 KiB and rejects content that does
  not match the declared allow-listed type, including HTML/XML/SVG markup
  declared as an image or `text/plain`. Magic-byte checks cover the allowed
  formats only; they are not a virus scanner, and a malformed PDF/ZIP/text
  file that starts with the right header gets through the type check. Image
  decode failures return `400`. No client file name is stored; files are
  served as `Content-Disposition: attachment` with a generated name, images and
  video/audio inline, all with `nosniff`, a sandbox CSP and
  `Cross-Origin-Resource-Policy: same-origin`. Existing media rows created
  before H7 are still served under the new headers; they are not re-checked.
- Presigned upload links are capped at 15 minutes (`UPLOAD_URL_TTL_SECONDS` max
  900). Attachment delivery URLs still default to 1 hour and can be configured
  up to 24 hours; view-once links remain capped at 300 seconds. A signed media
  URL is a bearer link usable by anyone who has it until it expires.
- The web CSP and security headers live in `docker/nginx.conf`, now an envsubst
  template with `PUBLIC_HOST` passed by compose. It allows `script-src 'self'`,
  inline style attributes, the media host `:9443` and LiveKit
  `wss://<host>:7443`. The guards and API header tests pass, but the nginx
  template and CSP were not run in a real Docker/nginx container or viewed in a
  real browser in this environment; check headers with `curl -sI` or
  `scripts/smoke.sh` after deploy and check the browser console for CSP
  violations (LiveKit, service worker, uploads, media, push). The dev Vite
  server does not send this CSP.
- CORS and socket.IO allow only `WEB_ORIGIN`; no wildcard. The API helmet CSP is
  `default-src 'none'`; media routes override it with the sandbox policy.
- Log scrubbing redacts sensitive keys, bearer tokens, signed query secrets and
  error stacks. It cannot detect a secret pasted into a message-free field with
  an innocent key, and it does not scrub data written by nginx, Docker,
  PostgreSQL or other processes.
- Socket handlers use the same membership-checked services as HTTP and no
  longer return raw internal error messages on acks. Tests cover an outsider
  send and a silent outsider room join; not every event was exercised over a
  live socket in this pass, and call/signaling membership relies on existing
  tests.
- No independent penetration test, fuzzing or load test was done. `docs/SECURITY.md`
  records the remaining trust limits: no end-to-end encryption, no antivirus
  scanning, unencrypted backups, push provider visibility and host/tailnet trust.

## Chat actions and composer (WP7 / C1)

- Viewed in headless Chromium at 360×800: the composer with its voice hint, 44 px
  controls and the message actions bottom sheet fit without overlap or sideways
  scroll; no text under 12 px in those areas. Shots 37 and 38 in `docs/ux-audit/`.
  Still not tried on a real phone: long-press, slide-to-cancel, voice recording
  with a real microphone, the soft keyboard and screen-reader output need a
  touch and device check.
- Hold-to-record needs pointer events. If the microphone permission prompt is
  still open when the finger lifts, that take is dropped; hold again after
  allowing. A click (keyboard, screen reader) toggles recording until Done or
  Cancel.
- Copy uses `navigator.clipboard` in secure contexts and falls back to
  `execCommand('copy')`; an older browser that refuses both shows an error toast.
- The voice preview plays through an audio element only when
  `URL.createObjectURL` exists; otherwise the preview shows the length text.
- The photo/video preview before sending uses the staged thumbnail (it opens
  the full lightbox with the signed URL when one is present).
- Undo for delete-for-me is a server restore, so it fails with an error toast if
  the message was deleted for everyone in the meantime or the connection is
  down.

## Calls (WP6 / C2)

- Viewed in headless Chromium at 360×800: the pre-call explainer (shot 39), the
  video call controls while ringing (shot 40), the incoming call banner (shot 41),
  the active call line and weak-connection prompt (shot 42), and the recipient
  call screen (shot 43), all in `docs/ux-audit/`. No sideways scroll, no overlap,
  44 px targets and no text under 12 px in these areas. Two breaks were found and
  fixed: the chat header cut the peer name to "RUNE KA…" after the call buttons
  grew to 44 px (the phone gap is now tighter), and the call controls bar wrapped
  with the divider left alone on the first row (divider and end button now share
  a wrapper and the phone spacing is smaller, so all four controls sit on one row
  at 360 px). Still not tried on a real phone or touch screen.
- Group call controls use the same shared bar, but they were not viewed in this
  pass because LiveKit does not run in the build VM.
- The active and poor-connection states in shot 42 were set in the call store in
  the running dev page; the peer connection in this VM gathers no ICE candidates,
  so a real connected call and a real poor-quality report were not seen.
- The chat header's Search and New conversation buttons are still 36 px, not
  44 px; making them larger would take the room the peer name needs at 360 px.
- The pre-call check reads the browser permission state. Where
  `navigator.permissions` cannot be asked about the microphone or camera, it
  cannot warn before the browser prompt. A refused permission still shows the
  call error card.
- The first-call explainer appears once per browser (`voidlink.call-check-seen`),
  not once per account.
- The pre-call check covers starting a call, joining a group call and "Call
  again". Answering an incoming call still goes straight to the browser prompt.
- "Call again" for a direct call starts a new call; it does not resume the old
  one. "Rejoin" for a group call needs the call to still be listed by presence
  and is hidden when no group call is listed.
- The weak-connection prompt uses the other side's 5-second quality sample.
  Group calls (LiveKit) have no weak-connection prompt yet.
- Focus moves to Accept when an incoming call banner opens. The banner does not
  trap focus, and Escape does not decline.

## Home-screen install

- The manifest and PNG icons exist (192 and 512 px, plus a safe-zone maskable
  pair and a 180 px apple-touch-icon), so a phone can install VoidLink to its
  home screen. They were rendered from `apps/web/public/logo.svg` and checked in
  a desktop browser and by `src/lib/installability.test.ts`.
- An install card now appears above the chat list when the browser offers
  install (WP-P6; see the WP-P6 section). It was only shown with a simulated
  event.
- Not yet installed to a real phone home screen, and iPhone push from the
  installed icon is not yet tried.

## Hosting (Phase 7 / item 2)

- Verified on the owner's Linux laptop (Docker 29, Compose v5, Node 22,
  Tailscale): secret generation, preflight, image build and `up -d`,
  Tailscale Serve, HTTPS health, upload round trip, LiveKit and coturn
  reachable on the Tailscale IP, and account promotion with `admin:first`.
- Not run in the build VM (no Docker or Tailscale here): the Dockerfiles,
  compose file and scripts are checked by syntax and review only, plus
  `scripts/check-prod-defaults.mjs` in `npm run verify`.
- Not verified on a real host yet: scheduled backup, restore, restore test,
  firewall rules, keeping the laptop awake, group calls over `wss://`, calls
  and push on real phones. See `docs/DEPLOYMENT.md` and the push checklist.
- The API image now installs `prisma` and `tsx` as pinned runtime dependencies
  and starts with `node --import tsx` (no `npx`, no download at start; also true
  for `scripts/restore.sh`). Checked by `scripts/check-prod-defaults.mjs`, the
  smoke check and a local `node --import tsx` start of the API config; the
  image itself was not rebuilt here (no Docker in the build VM).
- Group calls now use `LIVEKIT_URL=wss://<host>:7443`: LiveKit signaling is
  published on `127.0.0.1:7880` and `tailscale serve` fronts it on HTTPS 7443
  (RTC media stays on `TAILSCALE_IP`). This was not tried on a real host or
  phone yet. If the room cannot be reached, the app shows "Group calls are not
  available right now." (store test `groupCallAvailability.test.ts`). 1-to-1
  calls never use LiveKit; clear `LIVEKIT_URL` to run 1-to-1 calls only.
- An older `.env.production` keeps `LIVEKIT_URL=ws://<host>:7880` until you set
  `LIVEKIT_URL=wss://<host>:7443` or rerun `generate-secrets.mjs --force`;
  `scripts/preflight.sh` fails until it is fixed.
- `--ip` is now required by `scripts/generate-secrets.mjs` and becomes
  `TAILSCALE_IP`. Compose binds coturn/LiveKit ports only on that address, and
  the generated configs advertise it (`external-ip`, `node_ip`). Inside the
  containers coturn and LiveKit bind all container interfaces, because Docker
  port publishing does the host-side restriction. The host firewall must allow
  TCP/UDP 3478 and 5349, TCP 7880-7881 and UDP 49160-49200 / 50000-50100 on
  the tailnet interface.
- `scripts/preflight.sh` and `scripts/smoke.sh` were syntax-checked only; the
  `/dev/tcp` coturn check and `ss`/`lsof` port checks are Linux/macOS shell
  features and were not run on a real host here.
- MinIO is published on tailnet HTTPS port 9443 because presigned URLs are
  signed for their exact host and path; a same-origin `/s3` prefix breaks the
  S3 signature.
- Push and real-device call checks still need two real devices on the tailnet.
  `scripts/real-device-test.mjs` runs the automatic API, web, socket and presign
  checks, then asks the two-device checklist and writes the dated results under
  "Real-device run". Here it was run against the local API with stdin closed
  (all 10 automatic checks passed, all 18 checklist steps recorded NOT RUN) and
  the file replace logic was checked twice; no real two-device run was done.
- Backups are local files plus an optional off-machine copy added in H6:
  `scripts/backup.sh` keeps the newest 7 (`--keep=N`), copies the newest dump
  and media archive to `OFFSITE_BACKUP_DIR` / `--offsite=DIR`, and
  `scripts/restore-test.sh` restores a dump into a throwaway database and
  compares row counts with the live one. Example systemd timers for daily
  backups and monthly restore tests live in `ops/` (not installed for you);
  see "Host operations (H6)". Not run with Docker here; the script logic is
  checked with stub commands in `scripts/ops.test.mjs`.

## Group admin (6f.7)

- Invite links join directly; there is no join-request approval step.
- Ownership passes only when the owner leaves; there is no manual transfer
  screen.
- Invite links have no audit history and the list shows the newest 50.
- Group photo uploads are not removed when replaced; old images stay orphaned
  in storage.
- A muted member gets no push for that chat; in-app unread badges still count.
- The group panel and join screen were not viewed in a real browser; they are
  covered by jsdom tests only.

## Pin (6f.6)

- Any member can pin or unpin in a direct chat; in groups only the owner and
  admins can.
- A pin sends no notification or push to the other people in the chat.
- There is no limit on pins per person, only 50 per chat; the tray lists at
  most 50 rows.
- View-once and encrypted messages cannot be pinned; the pin returns 400.
- The tray bar and panel are placed above the message list; they were not
  viewed in a real browser and are covered by jsdom tests only.
- `message:update` only refreshes messages already loaded in the client window;
  older messages show the stored pin when their page loads.

## Forward (6f.5)

- A forward cannot carry a caption; the copied text is the original body.
- There is no bulk select: messages forward one at a time to up to 10 chats.
- Attachments are copied as new rows that share the original stored file, so one
  purge of the source does not remove the forwarded copy.
- A forward sends no notification or push of its own; the normal `message:new`
  event and chat badge cover it.
- The original author and source chat are not shown; the bubble only says
  "Forwarded".
- Not tried in a real browser: covered by jsdom tests only.

## Edit (6f.4)

- An edit sends no notification or push to the other people in the chat.
- There is no edit history view; old bodies are stored in `message_edits` only.
- Encrypted (E2EE) messages cannot be edited; the edit returns 400.
- Only plain `TEXT` messages can be edited; photo, video, voice and file
  captions cannot.
- `message:update` only refreshes messages already loaded in the client window;
  older messages show the stored edited text and mark when their page loads.
- The editor is a normal composer with a bar; there is no in-place bubble edit.
- Not tried in a real browser: covered by jsdom tests only.

## Reactions (6f.3)

- No notification or push when someone reacts to your message.
- The palette is fixed to 8 emoji; custom emoji are not supported.
- Long-press names use a pointer timer plus the context menu; a real touch
  device was not tested.
- `reaction:updated` only updates messages already loaded in the client window;
  older messages show the stored reactions when their page loads.

## Run-through (Step 0)

Run in this VM: local embedded PostgreSQL and S3, API and Vite on the dev
host, two seeded accounts (ashka; rune as admin) in two separate Chromium
profiles, and a new account for the ban check. Not two browser products.

- **Works:** sign in and out; live text and typing; read receipts; search and
  jump; photo, video and voice-note send and play; view-once burn; reply quote
  and jump; 1:1 call invite, banner, accept and hang up; story post, view and
  count (Seen by lists the viewer); contact add, block and unblock; report;
  admin dismiss and ban (sessions revoked, sign-in refused with "This account
  is suspended"); settings changes (display name, reduced motion) survive a
  reload.
- **Broken and fixed:** voice notes failed in Chrome with "Unsupported voice
  type: audio/webm;codecs=opus" because the upload allow-list compared the
  full MIME string. The server now validates and stores the base type
  (`fix/voice-note-mime`, regression test `media-mime.test.ts`).
- **Not checked here:** 1:1 audio/video media, screen share and PiP, because
  this VM's Chromium gathers no ICE candidates (a bare peer connection gets
  none), so calls stay at "Connecting…". Group calls show "Group calls are
  not configured on this server" until LiveKit runs (Phase 7). Push is still
  unproven.
- **Observed, fixed in `fix/shared-media-panel`:** the right-hand Shared media
  panel now lists the chat's photos, videos and voice notes instead of the old
  Phase 4 placeholder text.
- **Observed, fixed in `fix/call-ended-overlay`:** after a call ends, the call
  phase returns to idle at once and the "Call ended" note is a corner toast
  that clears after 4 seconds, so an incoming call in that window rings
  normally.

## Replies (6f.1)

- A quote shows text or the word `Call`/`Attachment` for media, with no
  thumbnail of the original.
- The reply bar names the sender by display name only; a reply to your own
  message still shows the name, not "You".

## Admin moderation (6e)

- Warn writes a `SYSTEM` notification row, but the client notification feed
  still lists missed calls only, so the warned account does not see the text
  in the app yet.
- Ban has no unban screen; `bannedAt` can only be cleared in the database.
  Moderation actions have no delete-message action yet.
- User lookup shows the last 20 reports and actions, with no paging.
- The stats day buckets use UTC, and `totalUsers` counts accounts that are not
  soft-deleted, including banned ones.

## Push notifications (6c, in progress)

- Real arrival is still unproven. Twice in a cloud Chromium at 360×800:
  "Turn on push" got a real FCM subscription and stored the row; "Send test"
  answered "Sent to 1 device." and FCM accepted it, but in 30–45 s nothing
  reached the service worker. `getNotifications()` stayed empty, and a
  quiet-hours device-zone report (which the worker sends on every push) never
  moved the row. Delivery stops between FCM and that browser, which looks like
  a limit of the cloud browser network, not of the app. Prove it on real phones
  over HTTPS with the checklist in `docs/DEPLOYMENT.md`.
- A push delivered straight to the worker through the DevTools protocol
  (`ServiceWorker.deliverPushMessage`) did show a notification: title, body,
  PNG icon `/icons/icon-192.png`, badge `/icons/badge-96.png`, the chat `tag`
  and `data.url` `/?conversation=<id>`. Opening that URL opened the thread and
  removed the query from the address bar. A click on a real OS notification was
  not tried; the worker's click handler is covered by `pushWorker.test.ts`.
- Notification `icon` and `badge` were `/logo.svg`. Chromium decodes
  notification images outside the page and cannot render an SVG, so the crest
  did not appear and Android would show its own badge. They are now PNGs:
  `icons/icon-192.png` and a 96 px white silhouette `icons/badge-96.png`.
- A notice that replaces an older one with the same tag is silent in Chrome
  unless `renotify` is set. Every chat message shares its chat tag, so a second
  message in the same chat replaced the first with no sound or vibration. The
  worker now sets `renotify: true` whenever a tag is present.
- No `pushsubscriptionchange` handler: when the browser replaces a device's
  subscription, the worker does not report the new endpoint. The server keeps
  the old one until it answers 404/410, the app still shows "On for this
  device" (the browser holds a subscription), and pushes stop until push is
  turned off and on again.
- The suite runs without VAPID keys and covers the stored rows and the disabled
  path only; `pushWorker.test.ts` runs `public/sw.js` in a sandbox.
- New messages push to offline recipients. Mentions push to the named account
  even when its tab is open, so an open app can show both the message and the
  notification.
- A mention is plain `@username` text, with no `mentions` column: the server
  reads the body at send time. The composer picker only writes that text.
- A mention of a name that matches nobody, or of someone outside the
  conversation, sends nothing.
- The picker has no scroll list and offers at most 6 people: a large group
  needs a longer name to narrow the list.
- Mentions are highlighted in the message text only. The conversation preview,
  search snippets and notifications keep plain text.
- A mention typed by hand can add a name faster than the picker offers it, so
  typing a full username plus a space is the same as choosing from the list.
- A missed call pushes only after the call closes. A caller who cancels before
  an answer counts as a missed call, so the callee is told even for a short
  ring.
- The offline check reads the chat namespace, so with more than one API instance
  the Redis adapter must be on; otherwise a tab open on another instance gets a
  second alert.
- Message and missed-call pushes go through a small in-memory queue (H1). A
  send or call close answers without waiting for push. Each subscription call
  has a 5-second timeout, up to 3 attempts with short delays, and dead
  subscriptions (404/410) are removed at once. Gaps: the queue lives in one
  process and is not saved to disk, so a restart drops waiting pushes (the
  message and call notification are already stored); above 500 waiting jobs a
  new job is dropped with a log line; a job that passes its 30-second deadline
  is abandoned, but its in-flight call can still finish and a later retry can
  send the same notification twice (the chat tag replaces it on the device);
  and the retry, timeout and stalled-endpoint checks use a mocked push service,
  not a real push endpoint or a real phone.
- Quiet hours follow each device zone while the app runs: on load, when the tab
  returns to the front, on a fifteen-minute beat, and when the network comes
  back. A closed tab or browser runs no code of its own.
- A push can still move a device zone with the app closed: the service worker
  sends the device zone back on the token in the push payload. This cannot help
  when that device's window covers the moment, because its push is skipped and
  the worker never wakes; the next app start then corrects that device.
- A device that never reported a zone reads the account zone, which the last
  active device keeps current. A device with an old reported zone keeps it until
  that device reports again, for example a laptop that travelled while off.
- The zone report route has no session and trusts the token in the push
  payload, so anyone who learns one device's token can move that device's
  quiet-hours zone. The payload is encrypted to the device, and a leaked token
  cannot read or change anything else.
- Without a device zone, a saved account zone, or with one the server does not
  know, the window is read in UTC.
- A push inside quiet hours is skipped, not queued: nothing arrives when the
  window ends. A missed call is lost for the same reason.
- The Settings "Send test" button and the test route ignore quiet hours, because
  the user asked for that notification right now.
- The zone list is whatever the running Node build knows; an unusual zone name
  that the browser accepts but Node does not is refused with a 400.
- A push subscription belongs to one account per device (H2). Sign-out removes
  the browser endpoint on the server before the session ends. On sign-in,
  register and password reset the web app sends the browser's current endpoint;
  when the row belongs to another account the server deletes it, and the
  browser subscription is unsubscribed because the owner recorded in local
  storage (`voidlink.push-owner`) differs. Gaps: cleanup needs the web client's
  `pushEndpoint` field, so an older or non-web client that signs in is cleaned
  up only when it next subscribes and the single row moves; if local storage is
  cleared, the next sign-in drops the browser subscription and push must be
  turned on again; an account switch in another tab while this tab stays open
  can leave the old account's row until the push service answers 404/410,
  because bootstrap cannot delete another account's row; and sign-out is driven
  by the client (the server logout route does not know the endpoint). The
  account-switch rules are checked by server tests and jsdom tests with a
  mocked push API, not on a real browser or phone.

## Stories (6b)

- Close circle reuses the contact's `isFavorite` flag; there is no separate
  close-circle editor yet.
- The viewer shows views and advances; replies, reactions and a story archive
  are not built.
- The story attachment keeps `messageId = null`, so the media sweep treats it as
  an orphan. The 24-hour orphan grace matches the story fuse, but a story that
  outlives it (clock skew) could lose its media early.
- Story media is signed against the story id and served through `/v1/media/:id`;
  a holder of a live token can fetch it until the token or the story expires.

## Blocks (H3)

- A block is enforced on the server for direct messages (create, send, edit,
  forward, react), direct calls (create and answering a ringing call), new
  groups, group add and invite links, group call invitations, group messages,
  search, pins, unread counts, live message/reaction/typing events, group
  rosters, presence, and message/missed-call push.
- A shared group is not split or hidden: both accounts stay members and can
  read each other's messages if the blocker taps to show or the blocked account
  reads normally. The blocked account is only removed from the blocker's view
  of the roster, preview, search, pins and events.
- A group message from a blocked sender reaches the blocker collapsed from the
  server (`senderBlocked: true`, content withheld). Tapping "Blocked user, tap to show"
  calls `GET /v1/messages/:id/reveal`; that full copy stays in the open tab
  until the next page load, which collapses it again.
- A group call started by a third member can still include both accounts; the
  LiveKit call tiles and media are not filtered by blocks. A block set during an
  already answered (active) call does not end it. Group calls started by either
  blocked account leave the pair out.
- A reply to a blocked user's message hides the quoted author and text for the
  blocker (`Blocked user`, no body). The blocked user still sees the full quote.
- Blocking does not emit a fresh conversation update to open tabs; a member
  list already on screen changes after the next conversation update or reload.
- A mention of the blocker by a blocked account sends no push, but the mention
  text still sits in the collapsed message and is visible after tap to show.
- Group system notes (for example "B added C") and the call history list can
  still name the blocked account; shared media is filtered, but old call records
  stay in both histories.
- Reveal was checked by server tests (real app, database and sockets) and one
  jsdom UI test; the collapsed row was not viewed in a real browser or on a
  phone.

## Contacts (6d)

- Adding a contact is immediate; there is no request or acceptance step.
- No QR code or invite link; people are found through the existing name search.
- The contact alias is stored and returned but the screen does not edit it yet.
- Reports land in the queue as `OPEN`; the admin dashboard in 6e reads them.
- Blocks stop direct messages and calls, group creation, group add and invite
  links, and call invitations; a shared group conversation is not split or
  hidden (see Blocks (H3)).

## Settings (WP8)

- The avatar field takes an image URL. It does not reuse the presign upload picker yet.
- Theme intensity scales the glow tokens (violet, gold and gem shadows); it does not
  retune the nebula shader or gradient stops.
- High contrast raises the hairline and glass tokens, removes panel blur and lifts
  dimmed bone text to full bone. It does not change photos, media or the scene.
- Larger text scales rem-based text by 12.5%; icons, fixed pixel sizes and the
  viewport layout stay the same. Checked on the Settings screen only.
- Sound packs preview through Web Audio tones in Settings (Play preview and on pack
  change). Message, call and send sounds do not play in the chat or call screens yet.
  Browsers without Web Audio play nothing; a page with no user gesture can stay silent.
- High contrast and Larger text are new columns (`highContrast`, `largerText`,
  migration `20261222000000_settings_accessibility`); older settings rows get false.
- Sessions show a plain browser and system name (for example "Chrome on Linux"), with
  the raw user agent only as a tooltip. Unknown agents show "Unknown device".
- Rapid saves in one panel share one toast while it is visible.
- Viewed in headless Chromium at 360×800 only (shots 44–48 in `docs/ux-audit/`). Not
  tried on a real phone or with a screen reader; High contrast and Larger text were
  not checked across every screen.

## Phone shell (WP-P1)

- Safe-area insets (`--safe-top`, `--safe-left`, `--safe-right`, `--safe-bottom`)
  resolve to 0 on desktop browsers. The notch and home-bar padding was checked
  only in code and with a stub, not on a real phone.
- The on-screen keyboard path (`useVisualViewport`) was checked in headless
  Chromium with a stub `visualViewport` of 500 px (dock hidden, composer ends at
  the keyboard edge) and by jsdom tests. It was not tried on a real phone; iOS
  Safari and Android Chrome report the keyboard differently.
- The wide layout (`md`) now needs width >= 768 px and height >= 500 px, so a
  very short desktop window also gets the single-pane phone layout. The 768 px
  tablet chat column (D3) and the rest of the tablet/laptop/desktop work stay
  open for WP-P4.
- Browser Back closes an open chat on the phone layout and Forward reopens it.
  Tab switches are not pushed to history, so Back on another tab leaves the
  page. On the wide layout no history entry is pushed.
- The chat slide-in uses the motion token, so the in-app motion switch and the
  OS reduced-motion setting both stop it. It was not viewed frame by frame.
- Pinch zoom leaves the shell at the layout size on purpose, so a reader can pan
  the zoomed page.

## States, motion and Lighthouse (WP-P6)

- Skeletons, error cards, the install card and the optimistic send bubble were
  viewed in headless Chromium at 360×740 and 1280×800 only, on the production
  build served by `vite preview` with the local API. Not checked on a real
  phone or with a screen reader. All eight sizes were re-captured in WP-P7, but
  only the loading, error and optimistic-send states at phone-small and laptop.
- Install prompt: the card was shown by dispatching a simulated
  `beforeinstallprompt` event; no real install dialog was opened in this VM.
  Chrome only fires that event over HTTPS (or localhost) when the manifest and
  service worker meet its install criteria, so the card stays hidden until
  then. iOS Safari never fires it, so there is no install hint there. "Not
  now" stores `voidlink:install-dismissed` and the card never asks again on
  that device; there is no "show install again" control (clear site data or
  install from the browser menu). `sw.js` gained a network-only navigation
  fetch handler for install eligibility; it caches nothing, so the app still
  has no offline mode, and a navigation while offline fails as before.
- Lazy chunks: `AppShell` (60.8 KiB gzip) and `JoinGroupScreen` (1.3 KiB gzip)
  load after sign-in behind the existing `LoadingVeil`. On a slow connection
  the veil now also covers that fetch. Not checked on a real slow connection;
  the sign-in page is the only bundle Lighthouse measured (entry 97 KiB +
  motion 40 KiB gzip).
- Optimistic send was tested by putting the browser context offline in
  headless Chromium (queue, "Sending" bubble, reconnect flush to "Sent"). A
  real phone losing signal mid-send, and a send that never reconnects, were
  not tried. The queued message stays in `voidlink:queue:<userId>` until the
  socket reconnects. H5 later changed media sends to queue too after upload;
  see the H5 section above.
- Motion: the in-app Reduced motion switch now also passes
  `reducedMotion="always"` to Framer Motion and sets a global
  `.reduce-motion *` rule (0.01 ms animations and transitions), and the OS
  setting turns off the skeleton pulse. The loading veil, typing embers,
  sending spinner and skeleton pulse were measured by computed style only,
  not watched frame by frame. The background canvas, cursor aura and call
  portal keep their own reduced-motion branches, which were not re-checked in
  this pass.
- Chat header: while this device is offline the second line says "You are
  offline" (it used to repeat "offline · offline" when the peer was offline
  too).
- Lighthouse: Lighthouse 12.2.1 in headless Chromium against the production
  build (`vite preview` with the local API), sign-in page only, on shared VM
  CPU: mobile 85 → 89 performance, 92 → 100 SEO, 256 → 197 KiB,
  LCP 2.8 s → 2.3 s, TBT 360 → 360 ms; desktop 100 → 100 performance,
  92 → 100 SEO, LCP 0.6 → 0.5 s, TBT 30 → 20 ms. Accessibility stayed 100.
  An earlier run of the same after bundle scored mobile 87 with TBT 400 ms
  (desktop TBT 40 ms), so the score is ±2 and TBT is noisy here. Best
  practices stays 96 because the anonymous page probes `/v1/auth/refresh`,
  which answers 401, and Chromium logs it; "unused JavaScript" remains in the
  entry chunk. The signed-in app and a real network profile were not
  measured. Summary: `docs/polish/lighthouse.json`.

## Visual system (WP-P5)

- Visual and type pass only: no API, database or call-logic change. All 44 px
  targets, WCAG 2.2 AA contrast, the 12 px text floor, skip link, dialog focus
  handling and `prefers-reduced-motion` stay in place.
- Fonts: two families only, self-hosted in `apps/web/public/fonts` — Space
  Grotesk (display and UI, 22,288 B) and JetBrains Mono (data, 31,432 B),
  53,720 B together, under the 100 KB limit. Both are the latin subset of the
  OFL fonts. Text outside the latin range (Cyrillic, Arabic, CJK, Greek, …)
  falls back to the system font, so non-latin names and messages change
  typeface. It was not checked with a non-latin display name.
- Cinzel and all Google Fonts links are gone from `index.html`; the headless
  run saw only the two local font files requested. Offline first load will use
  the fallback stack until the files are cached; the service worker caching was
  not re-checked here.
- Panels and modals are now opaque `#0d0817` / `#120c1d` with a 12 px radius,
  no blur, inner glow or chamfer. Chat bubbles keep their chamfered corner and
  the sent gradient; the legacy `.chamfer` CSS helpers still exist for the dead
  `DesignSystem.tsx` page, which is not routed.
- Labels, buttons, tabs, timestamps and headings are sentence case; the old
  wide-tracked uppercase `.text-inscribed` style is gone. The lore eyebrow
  names (“The ward”, “The creed”, “Reliquary”, …) were removed; panel titles now
  say what the panel holds (for example “Security”, “Shared media”, “Admin”).
  Tests that looked for the old uppercase text were updated; screen-reader
  users will hear the new plain labels.
- Sign-in: the Login/Create/Reset tab strip is replaced by a heading above each
  form and a switch link below it. At 360×740 the marketing headline is hidden
  and the register button ends at 682 px, so it fits without scrolling; this was
  measured only in headless Chromium, and only with the short validation hints
  that ship in the form (a long server error still pushes the button below the
  fold and the page scrolls).
- Settings tabs wrap to two rows at 360 px (they were clipped in a sideways
  scroller). On very narrow or very large-text settings the list may take more
  rows; it was checked at 360 px only.
- Admin: filters are a two-column grid below `sm` and the day counts wrap. The
  filter labels only exist on the reports list; the Look up form and account
  modal were not re-captured.
- Reaction chips are 44×44 with a 12 px emoji row; emoji rendering comes from
  the system font (the self-hosted fonts do not carry emoji). Forwarded messages
  now use the plain 12 px label.
- Viewer notes: after shots exist for phone-small (360×740), laptop (1280×800)
  and desktop (1920×1080) only. The calls overlay, story viewer/composer, the
  welcome/recovery dialogs and the tablet sizes were changed in type but not
  re-captured here; WP-P7 later re-captured those screens at every size, still
  in headless Chromium (the story viewer is still not captured). Nothing was
  checked on a real phone, with a screen reader, or by a pixel contrast
  scanner; contrast is still covered by the token tests only.
- Reports, Admin and Settings pages outside the captured tabs, and any non-latin
  fallback look, were not reviewed.

## Wide layout and consistency (WP-P4)

- Layout only: no API, database or call-logic change.
- Every wide breakpoint (`md` 768, `lg` 1024, `xl` 1280, `2xl` 1536) now also
  needs a height of 500 px. `sm` (640) stays width-only because it only scales
  controls inside the phone layout. A short desktop window gets the phone layout
  (single pane, bottom dock); this was measured at 1280×420 in headless Chromium.
- Below 1280 px the left rail is a 72 px icon strip. Its buttons keep a tooltip
  and an accessible name, but there is no visible group label ("More") and the
  collapse toggle is hidden until 1280 px. The expanded rail at 1280 px and up
  still follows the saved collapse choice.
- The conversation list is 280 px from 768 px and 320 px from 1280 px.
- The details panel docks only from 1536 px. On tablets and laptops between
  1024 and 1535 px the header details button opens the right sheet; it covers
  part of the chat while open and closes with its close button, a backdrop click
  or Escape. Group info and shared media are now reachable at those sizes too.
- The chat header, thread and composer are capped at 840 px and centred. The
  number is a layout choice, not measured for reading speed.
- Not viewed on a real tablet, touch laptop or phone in landscape. The 768,
  1024, 1536 and short-window checks ran in headless Chromium at DPR 2/1 only.
- The tablet rail, icon size and tooltips were checked in screenshots and the
  DOM only; hover tooltips on touch tablets do not show.
- Button sizes grew to at least 44 px everywhere, including Contacts row
  actions, Calls Refresh and Admin filters; a few rows wrap to a second line on
  a narrow phone (Contacts actions). Contacts, Admin and the other screens were
  not re-captured in this run; the 44 px rule is covered by a static test and
  the Refresh button was measured at 44 px on the laptop.
- Calls list (D20 refresh now 44 px, D24 layout), pre-call dialog, Admin day
  lines (D20) and the rest of the visual system (D13, D14, D19) stay open for
  WP-P5/6.
- Status: the duplicate gold button is fixed by making the empty-state action
  secondary; the screen was only captured at laptop and desktop, not at phone.
- After shots covered phone-small, tablet-portrait, tablet-landscape, laptop
  and desktop in this pass. WP-P7 later re-captured phone 390, phone-large,
  phone landscape and the remaining screens.
- The tablet-list screen (`tablet-portrait__chat-list-full` etc.) is not
  re-captured here; the list pane and rail are shown inside the chat shots.
- `docs/polish/after/phone-small__chat-details.jpg` was re-captured because the
  WP-P2 shot still showed the clipped cards.

## Call polish (WP-P3)

- Layout only: no change to call logic, signalling, media, API or database.
- Both call overlays are now opaque, with safe-area padding on the top and
  bottom. The insets resolve to 0 on a desktop browser; the notch and home bar
  on a real phone were not checked.
- Direct call states (ringing, active, weak) and the group tiles were set in the
  call stores in headless Chromium, as in Step 0. This VM has no ICE candidates
  and no LiveKit server, so a real connected call, remote video and real group
  media were not seen. The self-view tile used Chromium's fake camera stream.
- Group grid plans: portrait phone stacks in 1–2 columns, a short viewport
  (landscape phone) uses up to 5 columns and 1–2 rows, and a wide layout uses
  up to 3 columns. Eight tiles are 2-2-2-2 (portrait), 4-4 (short) or 3-3-2
  (wide). A tile never gets shorter than 6.5rem; if a room has more tiles than
  fit, the grid scrolls.
- Tile names truncate on one line. "Mic off" and "Sharing screen" are now
  icons with a title and a screen-reader label instead of visible text, so the
  label chip stays one line. Checked with the seeded names only, not with very
  long display names.
- The 1:1 active field has an opaque stage with a radial backdrop, a larger
  avatar and name at `sm`/`lg`, and larger controls at `sm` (64 px) and `lg`
  (80 px). Phone controls stay 56 px. The self-view tile is black and wider at
  `sm`/`lg`.
- Calls list (D20 refresh button 32 px, D24 layout), pre-call dialog tweaks and
  the incoming call banner are unchanged; they stay for WP-P5/6.
- After shots existed for phone-small, phone, phone-landscape, laptop and
  desktop in this pass; WP-P7 later re-captured the other sizes.

## Chat polish (WP-P2)

- The phone chat header shows back, title, details and the two call buttons.
  Search messages and New conversation now live only on the chat list header on
  the phone layout, so the title has room at 360 px; in-chat search from the
  phone is reached by going back to the list. The "Only this chat" filter shows
  on the wide layout, where the list and the chat share the screen.
- Chat list: a mute marker is shown from `mutedUntil` while the mute has not run
  out. No pin marker is shown because a conversation has no pin in the data
  model (only messages can be pinned, and those show in the pinned tray); that
  needs an API/DB change and was out of scope.
- The message actions button sits beside the bubble in the free side of the row
  and is shown on hover or keyboard focus; touch opens the same menu by
  long-press or right-click, which shows it as the bottom sheet. The old
  in-flow 44 px row was what made the large gap between messages on 360/390/768.
- Thread anchoring after late media load uses a `ResizeObserver` on the thread
  content while the reader is pinned, in a mid-history view on the wide layout.
  Checked by jsdom test and headless Chromium; real-phone late image load was
  not tried.
- The dark band under the chat header was the scroller top padding plus the
  first day divider's top margin; it is now 12 px (measured in headless
  Chromium at 360×740).
- The Chat details sheet on phones and tablets reuses `PeerPanel` unchanged;
  the clipped cards visible in it are D6 and stay open for WP-P4.
- The attach menu offers "Photo or video" and "Document or audio"; both open the
  same hidden file input with a narrower `accept` list. There is no separate
  camera-capture option (the system picker may still offer the camera).
- Photo and video bubbles use the stored width and height for a fixed aspect
  ratio, clamped to 0.8–1.78, so extreme images are cropped (`object-cover`).
  Media uploading itself was not re-tested here (no S3 stack in this run), so
  the photo/video bubble shapes are covered by unit and jsdom checks only.
- New chat and search now dock as phone bottom sheets (the shared `Modal` gains
  an opt-in `sheet` prop used by New chat; other dialogs stay centred).
- Owner phone screenshots: only 3 of 5 arrived (chat list, status, open chat).
  The composer with the real keyboard open, the call screen and settings are
  still missing. The keyboard path remains simulated in headless Chromium.
- Status screen: "New story" and "Post a story" are still two gold buttons for
  the same action (noticed on the owner's status screenshot); left for WP-P5/6.
- After shots existed for phone-small, phone and laptop in this pass; WP-P7
  later re-captured the tablet, desktop and other screens.

## Search

- Rare letters outside U+00A0–U+017F, U+0180–U+024F, U+0250–U+02AF, U+1D00–U+1DBF
  and U+1E00–U+1EFF are not pinned by the parity fixture.
- Symbols the dictionary folds (`©`, `®`, `½`, …) stay unmapped on purpose: marking
  punctuation for a letter query would be wrong.
