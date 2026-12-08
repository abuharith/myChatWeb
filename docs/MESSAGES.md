# Message history: the window, and the browser suite that guards it

A long thread is not a full list. The client keeps at most
`MAX_WINDOW_MESSAGES` (120) rows per conversation in memory
(`apps/web/src/store/chat.ts`) and slides that window as the reader pages,
because an unbounded timeline would grow for as long as a thread is scrolled.

## The invariants

1. **The window is bounded on every path.** Backward paging trims the newer
   edge, forward paging trims the older one, a live message trims the oldest row
   when the window is full, and a search jump — which merges a page before and a
   page after the hit — is centred and then cut back to the cap
   (`windowAround`). Whichever edge was trimmed is still reachable: `hasMore`
   and `hasMoreNewer` are set from the rows that were dropped, not from the
   response alone.
2. **The reader's row does not move.** `MessageList` remembers the rows on
   screen and their offsets before a re-render, then moves `scrollTop` by however
   far the first row that is _still in the DOM_ moved. Remembering several rows
   matters: when a full window drops the row the reader was anchored to, the next
   row takes over instead of the list falling back to a height guess.
3. **Two gestures move the viewport on purpose**: opening a thread — at its
   saved row, or at the newest row when there is no saved position — and a
   search jump (the hit, centred). Everything else — a page in either direction,
   a live message, a trim — preserves what is on screen.

## When there is no offset left to give

Invariant 2 works by moving `scrollTop`. At the very top of the scroller there
is nothing left to move: a live message that trims the oldest row while the
reader is parked at `scrollTop === 0` would drop that row and pull everything
up. The list gives the missing height to a blank band above the oldest loaded
row instead — `topSpacer` — so what is on screen holds still, and clears the
band in the pass where an older page replaces it.

The band is capped by `MAX_TOP_SPACER` (480 px). Without a cap, a reader who
parks at the top through a long burst would collect a band that eventually
fills the viewport and can never be scrolled past; past the cap the spacer
stops growing and the rows take the remaining shift, which is acceptable
because the older rows are one click away.

Two details keep this correct across commits:

- **The spacer renders in a second commit.** The pass that adds it also stores
  the pre-spacer metrics and drops the anchor before returning, so the commit
  that renders the band does not compare itself against the pre-trim rows and
  scroll by the height difference.
- **That pass sets `atBottom` from `pinned.current` itself.** The offset and the
  recorded pin are settled in the first pass even though the rows only move in
  the second, so without it the jump pill would describe the pre-trim position
  for one commit. The following spacer commit repairs the flag either way, which
  is why the settled DOM looks identical: only a per-commit reader can see it,
  so the `React.Profiler` test in `messageScroll.dom.test.ts` asserts on the
  commit rather than on the final DOM.

## Getting back to the newest row

A reader scrolled away can be mid-history, where the newest messages are not
even loaded. The list shows a pill — `N new messages`, or `Jump to latest` when
nothing arrived — and clicking it reloads the newest page and pins the bottom
(`jumpToLatest`).

## Reading position across reloads

The top visible row is saved per account in `localStorage` (at most one write
every 400 ms) as `{ messageId, seq }`. Opening a conversation replays that
position through the same jump path, silently — centred, no flash — and falls
back to the newest page if the row has since been deleted.

A thread the reader left at its newest row stores nothing: reaching the bottom
clears the entry, so reopening lands on the newest row instead of on a row the
window may since have trimmed away. The jump pill counts only other people's
messages as arrivals — a reader's own send, echoed back with a real sequence,
is not news to them.

## Accessibility

The scrollport is no longer an `aria-live` region: a page would re-announce a
hundred rows. A `role="status"` line reports the loaded row count instead, the
jump pill is a real button, and focus is handed to the scroller when
"Load earlier messages" disappears so keyboard paging does not drop to the page.

## The Playwright suite

The jsdom tests (`messageScroll.dom.test.ts`, `messageFocus.dom.test.ts`) supply
scroll metrics by hand; they cannot catch a jump that centres a row and then has
the next layout pass pull it back. The browser specs measure real rectangles:

| Spec                            | What it proves                                                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `message-history.spec.ts`       | opens at the newest row, backward and forward paging, anchored rows, search jump centring, snippet highlighting, a phone-sized viewport, a paging time ceiling |
| `message-window.spec.ts`        | a live message in a full window (at the top and mid-thread), the jump-to-latest pill, position restored after a reload, keyboard paging  |
| `message-history-group.spec.ts` | the same anchoring in a group thread, where author names make rows taller and uneven                                                     |

Run them from `apps/web`:

```bash
npx playwright install --with-deps chromium   # once; needs root
npx playwright test e2e/message-history.spec.ts e2e/message-window.spec.ts \
  e2e/message-history-group.spec.ts --reporter=line
```

Playwright starts the embedded PostgreSQL, migrates it, and boots the API and
Vite itself (`playwright.config.ts`), so no other process needs to be running.
`npm run test:e2e` runs the same specs plus the call flow (the group _call_ spec
is skipped unless `E2E_LIVEKIT` is set, because it needs a real LiveKit server).

Accounts are seeded straight into the database (`seedUser` in `e2e/helpers.ts`)
using a precomputed Argon2id digest of the test password, then signed in through
the real login route. Registering over HTTP is rate-limited to ten requests a
minute per IP, so a suite that registered its accounts could not be rerun
without waiting for the window to pass; the login route is unlimited while the
API runs with `NODE_ENV=test`.

If Chromium cannot launch without root, `--with-deps` will fail; install the
shared libraries another way (an apt download extracted into a directory, with
`LD_LIBRARY_PATH` pointing at it) and remember that font configuration is
separate — Chromium renders no text without a fontconfig file.
