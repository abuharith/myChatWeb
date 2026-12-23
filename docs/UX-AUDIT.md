# UX audit — Step 0 (HCI redesign pass)

Date: 2026-12-20

This audit starts the usability pass. It records what the running app does
today, not what the code intends. No app code was changed.

## 1. Method and limits

- **Stack:** local embedded PostgreSQL (55432), API on :4000 with embedded S3,
  Vite on :3000, seed data plus `artifacts/ux-seed.mjs` (photos, stories, a
  missed call, a report, contacts, a blocked account). Screenshots were taken
  by a Playwright script in Chromium (two browser contexts for calls). Shots 37–43
  are a later check of the WP7/WP6 follow-up, with the same stack.
- **Viewports:** 360×800 and 1280×800 for every state below.
- **Screens and states (images in [`ux-audit/`](ux-audit)):**

| # | State | 360×800 | 1280×800 |
|---|-------|---------|----------|
| 01 | Sign in | [m](ux-audit/01-signin-m.jpg) | [d](ux-audit/01-signin-d.jpg) |
| 01e | Sign in, wrong password | [m](ux-audit/01-signin-error-m.jpg) | [d](ux-audit/01-signin-error-d.jpg) |
| 02 | Register | [m](ux-audit/02-register-m.jpg) | [d](ux-audit/02-register-d.jpg) |
| 03 | New account, empty home | [m](ux-audit/03-empty-home-m.jpg) | [d](ux-audit/03-empty-home-d.jpg) |
| 04 | Home with chats (desktop: no chat open) | [m](ux-audit/04-home-m.jpg) | [d](ux-audit/04-home-d.jpg) |
| 05 | Direct conversation with photo | [m](ux-audit/05-chat-m.jpg) | [d](ux-audit/05-chat-d.jpg) |
| 06 | Message action row | [m](ux-audit/06-chat-actions-m.jpg) | [d](ux-audit/06-chat-actions-d.jpg) |
| 07 | Reaction palette | — | [d](ux-audit/07-reactions-d.jpg) |
| 08 | Typing | [m](ux-audit/08-typing-m.jpg) | [d](ux-audit/08-typing-d.jpg) |
| 09 | Photo staged in composer | [m](ux-audit/09-staged-m.jpg) | [d](ux-audit/09-staged-d.jpg) |
| 10 | Uploading (complete call held 5 s) | [m](ux-audit/10-uploading-m.jpg) | [d](ux-audit/10-uploading-d.jpg) |
| 11 | Recording a voice note | [m](ux-audit/11-recording-m.jpg) | [d](ux-audit/11-recording-d.jpg) |
| 12 | Connection cut (3 s after `offline`) | [m](ux-audit/12-offline-m.jpg) | [d](ux-audit/12-offline-d.jpg) |
| 13 | Search with results | [m](ux-audit/13-search-m.jpg) | [d](ux-audit/13-search-d.jpg) |
| 14 | Search with no results | [m](ux-audit/14-search-empty-m.jpg) | [d](ux-audit/14-search-empty-d.jpg) |
| 15 | New conversation modal | [m](ux-audit/15-new-chat-m.jpg) | [d](ux-audit/15-new-chat-d.jpg) |
| 16 | Calls ledger | [m](ux-audit/16-calls-m.jpg) | [d](ux-audit/16-calls-d.jpg) |
| 17 | Status list | [m](ux-audit/17-status-m.jpg) | [d](ux-audit/17-status-d.jpg) |
| 18 | Story viewer | [m](ux-audit/18-story-viewer-m.jpg) | [d](ux-audit/18-story-viewer-d.jpg) |
| 19 | Story composer | [m](ux-audit/19-story-composer-m.jpg) | [d](ux-audit/19-story-composer-d.jpg) |
| 20 | Contacts | [m](ux-audit/20-contacts-m.jpg) | [d](ux-audit/20-contacts-d.jpg) |
| 21 | Settings · Profile | [m](ux-audit/21-settings-profile-m.jpg) | [d](ux-audit/21-settings-profile-d.jpg) |
| 22 | Settings · Privacy | [m](ux-audit/22-settings-privacy-m.jpg) | [d](ux-audit/22-settings-privacy-d.jpg) |
| 23 | Settings · Notifications | [m](ux-audit/23-settings-notifications-m.jpg) | [d](ux-audit/23-settings-notifications-d.jpg) |
| 24 | Settings · Appearance | [m](ux-audit/24-settings-appearance-m.jpg) | [d](ux-audit/24-settings-appearance-d.jpg) |
| 25 | Settings · Devices | [m](ux-audit/25-settings-devices-m.jpg) | [d](ux-audit/25-settings-devices-d.jpg) |
| 26 | Media dock tab | [m](ux-audit/26-media-m.jpg) | [d](ux-audit/26-media-d.jpg) |
| 27 | Group chat (side panel on desktop) | [m](ux-audit/27-group-chat-m.jpg) | [d](ux-audit/27-group-chat-d.jpg) |
| 28 | Group call attempt, LiveKit off | [m](ux-audit/28-group-call-m.jpg) | [d](ux-audit/28-group-call-d.jpg) |
| 29 | Invite link not found | [m](ux-audit/29-join-error-m.jpg) | [d](ux-audit/29-join-error-d.jpg) |
| 30 | Outgoing call ringing | [m](ux-audit/30-call-ringing-m.jpg) | [d](ux-audit/30-call-ringing-d.jpg) |
| 31 | Call after accept (stuck at Connecting) | [m](ux-audit/31-call-connecting-m.jpg) | [d](ux-audit/31-call-connecting-d.jpg) |
| 32 | Call ended note (other side hung up) | [m](ux-audit/32-call-ended-m.jpg) | [d](ux-audit/32-call-ended-d.jpg) |
| 33 | Incoming call banner | [m](ux-audit/33-incoming-banner-m.jpg) | [d](ux-audit/33-incoming-banner-d.jpg) |
| 34 | Admin | [m](ux-audit/34-admin-m.jpg) | [d](ux-audit/34-admin-d.jpg) |
| 35 | Admin warn dialog | [m](ux-audit/35-admin-action-modal-m.jpg) | [d](ux-audit/35-admin-action-modal-d.jpg) |
| 36 | Admin account lookup | — | [d](ux-audit/36-admin-lookup-d.jpg) |

Shots 37–43 are a follow-up check of WP7 (C1) and WP6 (C2) at 360×800 in
headless Chromium, taken on 2026-12-22:

| # | State | 360×800 |
|---|-------|---------|
| 37 | Chat with composer and voice hint (C1) | [m](ux-audit/37-composer-360.jpg) |
| 38 | Message actions bottom sheet (C1) | [m](ux-audit/38-message-menu-360.jpg) |
| 39 | Pre-call explainer before a video call (C2) | [m](ux-audit/39-precall-360.jpg) |
| 40 | Call controls while ringing, video call (C2) | [m](ux-audit/40-call-controls-360.jpg) |
| 41 | Incoming call banner (C2) | [m](ux-audit/41-incoming-banner-360.jpg) |
| 42 | Active call with timer, quality and weak-connection prompt (C2) | [m](ux-audit/42-weak-connection-360.jpg) |
| 43 | Recipient call screen while connecting (C2) | [m](ux-audit/43-call-active-360.jpg) |

Shots 44–48 are the WP8 Settings screen at 360×800, taken on 2026-12-22:

| # | State | 360×800 |
|---|-------|---------|
| 44 | Settings · Profile with new hint | [m](ux-audit/44-settings-profile-360.jpg) |
| 45 | Settings · Notifications with sound preview and hints | [m](ux-audit/45-settings-notifications-360.jpg) |
| 46 | Settings · Appearance with two new switches | [m](ux-audit/46-settings-appearance-360.jpg) |
| 47 | Theme intensity 140%, High contrast and Larger text on | [m](ux-audit/47-settings-high-contrast-large-360.jpg) |
| 48 | Settings · Devices with plain device names | [m](ux-audit/48-settings-devices-360.jpg) |

- **Not checked here:**
  - Real phones and touch input. Chromium ran with a desktop pointer; the
    mobile shots show the 360 px layout, not real touch behaviour, soft
    keyboard, safe areas or phone fonts (no web fonts load in this VM, so the
    fallback serif/sans is shown).
  - Call media. Chromium in this VM gathers no ICE candidates, so an accepted
    call stays at "Connecting…" (shot 31). Connected state, quality badge,
    mute/camera effects and PiP were not seen.
  - Group calls (no LiveKit, shot 28 shows the error path), push, landscape,
    200% text zoom, narrow text scaling and screen reader output.
  - The desktop-only side panel (group admin, shared media) is not in the
    360 px shots because it has no mobile rendering.

## 2. Measurements behind the findings

Counts are over `apps/web/src/**/*.tsx`.

| Item | Measured |
|------|----------|
| Text below 12 px | **153 uses in 29 files**: 8 px ×2, 8.8 px ×23, 9.3 px ×10, 9.6 px ×58, 9.9 px ×6, 10.4 px ×45, 11.2 px ×8, 12.5 px ×1 |
| Text at 12 px | 95 `text-xs` + 28 `text-inscribed` (12 px) |
| Low-opacity text | 167 uses of `text-bone/25`…`/50` (25 6×, 30 13×, 35 27×, 40 62×, 45 37×, 50 22×) + 3 at `/20` |
| Contrast of `text-bone/<opacity>` on panel `#0d0715` | full 16.4:1 · /60 6.2 · /55 5.3 · **/50 4.6** · **/45 3.9** · **/40 3.3** · **/35 2.8** · **/30 2.3** · **/25 2.0** (on `#141020` the same ±2%) |
| Token contrast | `--titan-gold-700` 4.08:1 on `#0d0715`, 3.84 on `#141020`, 3.59 on `#1c1729`; `--titan-purple-500` 2.83 / 2.66 / 2.49; `#9a47d6` (third stop of `--grad-titan`) 4.09 with bone text |
| Where those tokens appear | `gold-700`: one decorative gradient (`ConversationList` active bar) + DesignSystem page; `purple-500`: palette/DesignSystem only. Neither is used as a text colour in TSX today. The visible failures come from the opacity utilities above and the primary button gradient. |
| Browser-native dialogs | 1 (`window.confirm`, `MessageList.tsx:784`, delete for everyone) |
| Toast system | none; two inline notes (Forwarded, Call ended) and one call-error card |
| Live announcements | 0 `aria-live` attributes; 7 `role="status"` and 11 `role="alert"` nodes (one persistent live region: the screen-reader page summary in `MessageList`) |
| Empty states | 8 exist (chat list, empty channel, thread, calls, status, contacts, shared media, search); only 2 have a button ("Post the first story", Retry in media) |
| Keyboard shortcuts | only Enter / Shift+Enter in the composer, arrow keys in the dock, Esc in modals, search and story viewer; no Ctrl/Cmd+K |
| i18n | no layer; 12 `toLocale*` calls, 1 `Intl.*` use |
| Global focus ring | `:focus-visible { box-shadow: var(--focus-ring) }` in `styles/index.css` — present on every element; 12 `outline-none` sites rely on it or on a `focus-within` border |

## 3. Issues (screen · principle · severity)

Severity uses the Nielsen 0–4 scale (4 blocker, 3 major, 2 minor, 1 cosmetic).
Principle numbers are the 13 design principles from the brief (P1 visibility of
status … P13 accessibility).

### A. Navigation (WP1)

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| A1 | All screens, 360 px (04, 05, 26) | Bottom dock is 6 gems (7 for admins), **icon only**. `title` tooltips do nothing on touch. Nothing says which gem is Chats, Calls, Status, Media, Contacts, Settings or Admin. | P6, P12 | **3** |
| A2 | All screens, 1280 px (04-d) | Vertical rail of icon-only gems floats at the right edge; only hover reveals 0.65 rem uppercase labels. 7 items for an admin, no grouping. | P6, P12 | 2 |
| A3 | 360 px inside a chat (search step) | Chat takes the full screen. Search and New chat exist only in the list header, so from inside a chat the user must first find the 32 px back chevron. | P7, P8 | 2 |
| A4 | Dock active state (all shots) | The active tab is shown only by gem glow; no text and no shape change other than glow (colour-only cue). | P1, WCAG 1.4.1 | 2 |
| A5 | Tab and scroll memory | `AppShell` keeps the tab in `useState('chats')`; a reload always returns to Chats; list scroll position is not kept. | P7 | 1 |
| A6 | Unread / missed badges (04-m, 33-m) | Badge is a 14 px circle with 8.8 px text; dock badge `aria-label` is good, but the in-app badge colour alone marks "missed" (`text-ember` on 10.4 px) and the ringing dot has no text. | P1, P11 | 2 |

### B. Readability and contrast (WP5)

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| B1 | All screens | 153 places use text below 12 px (8–11.2 px), in 29 files: dock badge 8.8 px, message actions 9.6 px, timestamps 9.6 px, "LIVE" 8.8 px, composer hint `0.55rem`/20% (≈1.5:1), admin stat days 9.6 px, recording timer/buttons 9.3–10.4 px. | P13 | **3** |
| B2 | All screens | 167 uses of `text-bone/25…/50`. Anything at /45 or lower fails 4.5:1 (3.9 down to 2.0). Examples seen: timestamps, previews, hints, contact @names, "demo accounts…" line (25%), Search "X found" line (30%), empty-state body text (35%). | P13 (WCAG 1.4.3) | **3** |
| B3 | Primary buttons (sign in, accept call, send bubble) | `--grad-titan` runs purple-700 → purple-500 → `#9a47d6`; bone 15 px text on the light end measures **4.09:1**. | P13 | 2 |
| B4 | Tokens `--titan-gold-700`, `--titan-purple-500` | 4.08:1 / 3.59:1 and 2.83:1 / 2.49:1 on the panel colours — both fail for text and small UI marks. Today they are only decorative, but any use for text is unsafe. | P13 | 2 |
| B5 | Composer hint (05-d, 12-d) | "Enter to send · Shift+Enter for a new line · @ to mention · drag, paste or attach media" is `0.55rem` `text-bone/20` — almost invisible. | P13, P10 | 2 |
| B6 | 200% zoom, landscape | Not tested here. `h-[100dvh] overflow-hidden` plus `min-w` inputs (admin lookup `min-w-[12rem]`) are the likely break points; add to WP5 test list. | P13 | — (unverified) |

### C. Sign-in and registration (WP4)

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| C1 | Sign in, register (01, 02) | Developer and demo copy in the shipped UI: "Hashed with Argon2id.", "Sessions rotate on every refresh… Argon2id at rest, JWT in flight.", "api · socket.io · postgres", "v0.3 · the link awakens", three demo-account buttons and **"demo accounts are seeded with the password voidlink-dev"** — shown in every build, not only DEV. | P2 | **4** |
| C2 | Sign in, register | No "Forgot password" path and no recovery code at registration. A friend who forgets the password cannot get back in. | P3, P9 | **4** |
| C3 | Sign in / register at 360×800 (01-m, 02-m) | The lore masthead, paragraph and demo line push the form down; the primary button sits at the bottom edge on sign in, and the password field and submit button are fully below the fold on register. | P8, P11 | **3** |
| C4 | Sign in, register | Fantasy wording for ordinary controls: "Sigil or email", "Ward phrase", "Open the gate", "Bind the sigil", "Take your seat", "Forge a new sigil". Placeholders "ashka" / "new_titan" are seed names. | P2 | **3** |
| C5 | Sign in, wrong password (01e) | Single generic red box at the bottom ("Invalid credentials"), below the fold at 360 px, not tied to a field, no hint what to do next, and the error is not focused. | P9 | **3** |
| C6 | Register | Hint "3–32 letters, numbers, underscores" is good, but no live validation and no field-level error; display name has no `name`/autocomplete; no show-password toggle on either form. | P6, P9 | 2 |

### D. Destructive actions and errors (WP3)

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| D1 | Message row, own message | "Delete for everyone" opens the **browser `window.confirm`** ("Delete this message for everyone? This cannot be undone."). No themed dialog, no Undo. Only one such call exists, but it breaks the identity and the dialog pattern. | P4, P3 | **3** |
| D2 | Contacts (20), message row, pins | Block, Remove, Delete for me, Unpin, Remove member, Leave group and session Sign out complete at once with no confirmation and no Undo. On Contacts the four 32 px buttons ("Close circle / Report / Block / Remove") sit side by side on one row; Block and Remove are one tap away. | P3, P5, P11 | **3** |
| D3 | All screens | No toast system. Only two inline notes exist (Forwarded; Call ended) and one call-error card. Copy, mute, pin, leave, block, profile save give no visible confirmation (profile shows a 12 px "Saved"). | P1, P4 | **3** |
| D4 | Connection dropped (12-m/d; `context.setOffline`) | **3 s after the connection is gone the header still says "linked" and "LIVE"**, the typed message shows no "waiting" state, and the composer still looks ready. Only after the Socket.IO ping timeout does a 9.6 px mono line appear ("offline · messages queue and send on reconnect"). | P1 | **3** |
| D5 | Group call attempt (28-m/d) | Error card "Group calls are not configured on this server" (developer wording) is pinned bottom right, never auto-clears, survives navigation to other screens (still visible in 12-d), covers the side panel on desktop and **covers the mobile dock**, so taps on Chats do nothing until the tiny "DISMISS" link is tapped (observed: 30 s click timeout). | P1, P2, P9 | **3** |
| D6 | Hanging up your own call | Tapping Hang up while ringing or connecting closes the overlay with no note: `hangup()` clears `endedReason` and the later `call:ended` broadcast is ignored because `call` is already null. The "Call ended" note only appears when the other side ends the call (32). | P1 | 2 |
| D7 | Call-ended note (32-d) | Good position and 4 s lifetime, but the reason is shown as the raw enum in 9.6 px mono: "HANGUP". | P2 | 1 |
| D8 | Admin (34), calls list (16) | Raw enum labels "SPAM", "OPEN / REVIEWING / RESOLVED / DISMISSED"; "reported by @sable 12/20/2026, 4:35:40 PM"; call preview "Call"; dates are browser-locale dependent. | P2, P4 | 2 |
| D9 | Error wording across screens | Mixed: "Invalid credentials", "Invite link not found" (no next step), "Could not load shared media.", "No embers answer that.", "No titan answers that name." Most say what failed; few say why or what to do next. | P9, P2 | 2 |

### E. First run and empty states (WP2)

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| E1 | New account (03-m, 03-d) | After registration the user lands on "No links yet — Seek a titan by sigil and open the first channel." with **no button**; the only way forward is a 32 px unlabeled "+" icon in the list header. Desktop centre repeats lore ("Choose a channel, Talia…") and a decorative "typing · presence · read receipts are live" line. | P10, P2, P8 | **3** |
| E2 | After registration | No welcome, no 3-step start, no getting-started checklist, no hint that photo, voice note and call exist. | P10 | **3** |
| E3 | Empty states (calls 16, status 17, contacts 20, search 14, shared media, thread) | Eight empty states exist, but only two have an action button; wording is inconsistent (lore vs plain); Contacts and Calls give no one-tap action. "The channel is silent — Send the first ember." has no action. | P4, P10 | 2 |

### F. Chat, composer and message actions (WP7)

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| F1 | Message row (06-m, 06-d) | The action row is `opacity-0` until hover or focus. On a phone there is no hover: nothing marks a message as actionable, and the row only appears if a tap lands on an invisible button. **No long-press and no right-click menu.** | P6, P7 | **3** |
| F2 | Message action row | Seven 9.6 px uppercase text links in one row (React, Edit, Reply, Forward, Pin, Delete for me, Delete for everyone). Targets are ~16 px tall with ~12 px gaps. At 360 px "Delete for everyone" wraps to two lines at the bubble edge (06-m). Destructive items sit at the same weight as Reply until hover colour. | P11, P12, P4 | **3** |
| F3 | Composer (05, 08) | Attach (+) and mic are 32×32 px icon-only buttons with no visible hint. First-use guidance for "hold to record" does not exist. The recording bar uses 9.3 px "cancel"/"send" (~24 px tall). The send button is 40×40 px. | P11, P6 | **3** |
| F4 | Conversation (05-m/d) | Status ticks are icons only (single/double tick, violet triple); no text state, no "failed with Retry" on the bubble itself (failures render as a 10.4 px inline line under the message with a Retry link). | P1, P2 | 2 |
| F5 | Open chat with a new live message | No `aria-live`; the only screen-reader status line says "N messages in this thread" after a page load. New arrivals, unread divider and date separators are not announced. | P13, P1 | 2 |
| F6 | Jump pill, date separators, pinned tray | Present and working (observed in code and shots); jump pill appears with count. Keep. | — | 0 |

### G. Calls (WP6)

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| G1 | First call | No pre-call explainer or device check. Tapping call immediately rings with only the browser's own permission prompt; no screen explains a blocked camera/mic or that calls need HTTPS. | P9, P10 | **3** |
| G2 | Call overlay (30, 31) | Controls are four round icon-only buttons (mic 44, screen 44, camera 44, hang-up 48 px) all in a row with the same shape; nothing is labeled in words; the hang-up button is not separated from the rest. | P6, P5, P11 | **3** |
| G3 | Call overlay | Caller sees "RINGING…" (same word as the callee side), then "CONNECTING…"; both are 10.4 px uppercase mono. Answered state shows a 9.3 px mono timer. Quality badge is a 9.6 px dot + word with `title` detail; no "Weak connection" prompt. No "Rejoin" after hang-up. | P1, P2 | 2 |
| G4 | Incoming banner (33) | Clear words ("INCOMING VIDEO CALL", name, @username) and a full-width row on mobile — good. Accept/Decline are 40 px tall (`min-h-10`), below 44 px; banner is `role="alertdialog"` without moving focus. | P11, P13 | 2 |
| G5 | Group overlay vs 1:1 overlay (28) | Group controls show words ("Mic off", "Cam", "Share", "Leave") at 9.6 px inside 44 px circles; 1:1 uses icons only; two different control languages for the same actions. | P4 | 2 |

### H. Settings (WP8)

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| H1 | Settings · Appearance (24) | "Theme intensity" is a slider with no hint and no visible effect; sound packs (23) have no preview and play nowhere; both are saved silently. | P1, P4 | **3** |
| H2 | Settings · Appearance | No "High contrast" and no "Larger text" option. | P13 | **3** |
| H3 | Settings · Profile (21-d) | Hint reads "Paste an image link. **The upload picker lands in a later pass.**" — roadmap copy shown to users. | P2 | 2 |
| H4 | Settings · Notifications (23), Privacy (22) | Switches are 20×36 px with the label wrapper as the hit area, but no hint explains Message/Call/Send sounds, Desktop notifications or Film grain (only 5 of 11 toggles have a description). | P6, P11 | 2 |
| H5 | Settings · Devices (25-m) | Shows raw user agent ("Mozilla/5.0 (X11; Linux x86_64) Ap…"); the "SIGN OUT" button is clipped to "IGN OU" at 360 px. | P2, P11 | 2 |
| H6 | Settings tabs (22-m) | Five tabs wrap to two rows at 360 px; buttons are ~32 px tall, 12 px uppercase. | P11 | 1 |

### I. Contacts, stories, media, admin

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| I1 | Contacts (20-m) | Every row carries four 32 px buttons that wrap onto a second line; equal weight for "Close circle", "Report", "Block", "Remove"; "Close circle" is unexplained on the row; Block/Remove have no confirm or undo. | P5, P11, P12 | **3** |
| I2 | Media tab (26-m) | Tells the user to "look in the Shared media panel", but that panel renders only at ≥1280 px (`hidden … xl:flex`). On phones and tablets the instructions point to something that does not exist. | P9, P2 | **3** |
| I3 | Story list / viewer (17, 18) | List is readable ("New story" is a clear primary). Viewer has 12 px "BACK / NEXT" text arrows and prints the raw visibility "contacts"; viewer has no focus trap. | P2, P13 | 1 |
| I4 | Admin (34-d) | "Messages · 7D" day line is clipped ("12-14 0 · 12-15 0 · 12-16 0 · …"); Admin is reachable only through an unlabeled shield gem. | P1, P6 | 2 |

### J. Cross-cutting (WP9, WP10, WP11)

| ID | Screen / state | What happens | Principle | Severity |
|----|----------------|--------------|-----------|----------|
| J1 | Whole app | No command palette, no Ctrl/Cmd+K, no shortcut sheet. Keyboard works for basics (tab order, Enter, Esc). | P7 | 2 |
| J2 | Whole app | No i18n layer; strings inline; dates via `toLocale*` (12 sites). | P4, P13 | 2 |
| J3 | Search dialog (13) | `role="dialog" aria-modal="true"` with Esc, but it is not built on `Modal` and does not trap or restore focus. | P13 | 2 |
| J4 | Loading states | Skeleton exists only in the conversation list; Calls, Status, Settings, Search and Media use small text lines ("Reading the ledger…", "Gathering visions…", "Loading settings…"). No skeletons that match final layout. | P1, P4 | 2 |
| J5 | Low power / data | Low power and reduced motion exist and are respected (global CSS + `MotionConfig`); no Data saver, no default from `deviceMemory`/network type, no install prompt. | P1 | 2 |
| J6 | Error/loading accessibility | Focus ring is global and gold (`:focus-visible` in `index.css`) — good baseline. No skip link. No focus return check yet for custom overlays (Search, StoryViewer). | P13 | 2 |

## 4. Corrections to the brief (measured, not assumed)

- `text-xs` appears 95 times, not ~250. Including `text-inscribed` (12 px) and
  the 153 sub-12 px sizes, about 276 places use 12 px or less.
- `--titan-gold-700` and `--titan-purple-500` do fail as text colours (4.08 /
  2.83 on the abyss), but no TSX uses them for text today. The real contrast
  failures are the `text-bone/25…/45` opacity utilities and the light end of
  the primary-button gradient (4.09:1).
- `window.confirm` appears once. Admin moderation already uses the themed
  `Modal` with the consequence in the button ("Ban account") — reuse that
  pattern.
- There is no toast component at all (two inline notes). `aria-live` appears
  zero times; `role="status"`/`role="alert"` nodes exist (18 in total).
- Empty states: eight exist now (the earlier "only one" is out of date), but
  only two have an action button and the wording is inconsistent.
- The 0.55–0.6 rem sizes are real (and worse): 8–11.2 px is used in 153 places.

## 5. Strengths to keep

- Identity: void-black, purple, gold, gems, chamfers read well on desktop and do
  not fight the content. Decoration should stay behind meaning.
- The global gold focus ring, `Modal` focus trap/restore, incoming-call banner,
  admin/report dialogs, staged-attachment chip with "View once", recording
  waveform bar and the desktop side panel are good foundations to reuse.
- Reduced-motion and low-power modes are already wired through tokens.

## 6. Ranked issues (highest first)

1. **C1** – developer/demo copy and the demo password are visible in the hosted
   sign-in screen (severity 4).
2. **C2** – no account recovery path (severity 4).
3. **A1** – icon-only mobile dock, 6–7 unlabeled tabs (3).
4. **B1/B2** – 153 sub-12 px text sites; 167 low-contrast text utilities (3).
5. **C3/C4/C5** – sign-in form below the fold at 360 px, lore labels, generic
   bottom-of-form error (3).
6. **F1/F2/F3** – message actions invisible on touch and tiny; composer touch
   targets 32–40 px (3).
7. **D1/D2/D3** – native `window.confirm`, no Undo or confirmation on
   destructive actions, no toast feedback (3).
8. **D4/D5** – stale "linked/LIVE" for seconds after the connection drops;
   technical group-call error blocks the mobile dock (3).
9. **E1/E2** – no first-run guidance and an action-less empty home (3).
10. **G1/G2** – no pre-call explainer; icon-only call controls (3).
11. **H1/H2** – inactive appearance/sound controls; no High contrast or Larger
    text (3).
12. **I1/I2** – crowded Contacts row with unguarded Block/Remove; Media tab
    points phones at a desktop-only panel (3).
13. All severity-2 items (A2, A4, A6, B3, B4, B5, C6, D6, D8, D9, E3, F4, F5,
    G3, G4, G5, H3, H4, H5, I4, J1–J4, J6).
14. Severity-1 items (A5, D7, H6, I3).

## 7. Proposed work-package order

The brief's order works, with two changes: **WP5 moves to second** (its tokens
and touch-size rules are used by every later package, and the acceptance
criteria test it globally), and **WP7 moves before WP6** (message actions and
composer need the WP3 undo/toast and WP5 sizes; calls then reuse the same
controls). The usability test after WP1–WP5 is still after the first five.

| Order | WP | Why here | Size |
|-------|----|----------|------|
| 1 | **WP1** Navigation you can read | Changes the shell all other screens live in; fixes A1–A6 and mobile access to Search/New chat. | M |
| 2 | **WP5** Readability and accessibility | One token/class pass removes B1–B5 and sets touch-size and focus rules for every later package; add the token contrast test. | L |
| 3 | **WP3** Feedback, errors and undo | Toast + Undo + confirm-modal + connection state; D1–D9; sets the error sentence pattern and is reused by WP2, WP4, WP6, WP7, WP8. | L |
| 4 | **WP2** First-run and empty states | Welcome (3 steps), getting-started card, all empty states with one action; uses WP1 labels and WP3 patterns. | M |
| 5 | **WP4** Sign-in and registration | 4a first: remove dev/demo copy (DEV only), plain labels, show-password, live validation, field errors, focus first invalid, autofill/keyboards. 4b second: recovery code + Forgot password + admin-assisted reset. | M + L |
| 6 | **WP7** Chat composer and message actions | One message menu (long-press / hover / right-click), labelled composer buttons, first-use hints, preview before send, screen-reader announcements. | L |
| 7 | **WP6** Calls that explain themselves | Pre-call permission/device check, HTTPS/browser message, worded call states, labelled controls, separated end button, Rejoin 10 s, weak-connection prompt. | L |
| 8 | **WP8** Settings you can understand | Task groups, one-line descriptions, working theme intensity and sound previews, High contrast, Larger text, immediate preview + saved confirmation. | M |
| 9 | **WP10** Low-data and low-end phones | Data saver default from network info, low-power default from `deviceMemory`, blurhash placeholders with reserved size, skeleton loaders, one-time install prompt. | M |
| 10 | **WP9** Efficiency for regular users | Ctrl/Cmd+K palette, `?` shortcut sheet, keyboard shortcuts; hidden on phones unless a keyboard is present. | M |
| 11 | **WP11** Ready for translation | One message catalogue, English base, one pilot language in Settings, `Intl` for dates/times/numbers. Last because it touches every string. | L |

## 8. Decisions I need before coding

1. **Order:** accept the order above (WP1 → WP5 → WP3 → WP2 → WP4 → WP7 → WP6
   → WP8 → WP10 → WP9 → WP11)?
2. **Account recovery (WP4b):** this is the one allowed new feature and it needs
   a schema change — a recovery-code hash on the user (or a recovery table) and
   reset endpoints, plus an admin-assisted reset route. May I add that
   migration?
3. **New settings (WP8, WP10):** High contrast, Larger text and Data saver need
   new fields in `UserSettings` (Prisma migration + shared schema) if they are
   to follow the account. Alternative: keep them in local storage only. Which
   do you want? (My recommendation: add the fields; it is an additive
   migration.)
4. **i18n (WP11):** the brief suggests i18next, which adds a dependency (stop
   rule). Choose: (a) a small zero-dependency typed catalogue in
   `packages/shared` with one pilot language (my recommendation), or (b)
   approve `i18next`.
5. **Sound packs (WP8):** generate short tones with the Web Audio API
   (no audio files, no dependency) so packs and preview work, or ship small
   audio files? (My recommendation: Web Audio tones.)

Shots and this report are uncommitted in the working tree; coding starts after
your confirmation.
