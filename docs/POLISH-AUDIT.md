# VoidLink polish audit (Step 0)

Measured on 2026-12-23 in headless Chromium (Playwright) against the local dev
stack (Vite + API + seeded accounts). **Nothing here was seen on a real phone.**
Every screenshot in `docs/polish/before/` is named `<size>__<screen>.jpg`.

## Sizes and method

| Name | Viewport | DPR | Touch | Notes |
| --- | --- | --- | --- | --- |
| phone-small | 360×740 | 3 | yes | low-end Android |
| phone | 390×844 | 3 | yes | iPhone class |
| phone-large | 430×932 | 3 | yes | large phone |
| phone-landscape | 844×390 | 2 | yes | rotated phone |
| tablet-portrait | 768×1024 | 2 | yes | |
| tablet-landscape | 1024×768 | 2 | yes | |
| laptop | 1280×800 | 1 | no | |
| desktop | 1920×1080 | 1 | no | |

- 232 capture steps, 222 screenshots, **0 horizontal document overflow** in every
  captured shot and **0 text under 12 px** detected by the DOM probe.
- 10 steps could not be captured: Search and New chat at every width ≥ 844 px.
  The cause is a real defect (**D8**, the message actions menu at ≥ 640 px does
  not take focus, so Escape is ignored and its backdrop blocks every click), not
  a missing screen. Re-capture after D8 is fixed.
- Call states were set in the store (ringing/active/weak, group tiles 2/4/8);
  this VM has no ICE candidates and no LiveKit server. Media bubbles (photo,
  video, voice note), reply/reaction visuals, the story viewer and a real
  on-screen keyboard were not captured (see "Not captured").
- The "before" thread shows several "Missed video call" bubbles and a reported
  "Audio call" because each capture run opens a call and closes it. That is test
  data, not a product defect.
- Contrast was checked by the existing token tests, not by a pixel scanner here.

## Audit table

Verdict: **good** = no defect seen at this size; **needs work** = one or more
defects listed below (codes in brackets).

| Screen | 360×740 | 390×844 | 430×932 | 844×390 | 768×1024 | 1024×768 | 1280×800 | 1920×1080 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Sign in | needs work [D13,D14] | needs work [D13,D14] | needs work [D13,D14] | good layout [D13] | good layout [D13] | good layout [D13] | good layout [D13] | needs work [D13,D4] |
| Register | needs work [D14] | needs work [D14] | needs work [D13] | needs work [D14] | good layout [D13] | good layout [D13] | good layout [D13] | good layout [D13] |
| Welcome dialog | good | good | good | good | good | good | good | good |
| Chat list (empty) | good [D13] | good [D13] | good [D13] | needs work [D2] | needs work [D3] | good layout [D13] | good layout | needs work [D4] |
| Chat list (full) | needs work [D18,D17] | needs work [D18,D17] | needs work [D18,D17] | needs work [D18] | needs work [D18] | needs work [D18] | needs work [D18] | needs work [D18] |
| Open chat (short) | needs work [D1,D7,D17,D19] | needs work [D1,D7,D17,D19] | needs work [D1,D7,D17,D19] | needs work [D2,D7] | **needs work [D3]** | needs work [D7] | needs work [D5,D6] | needs work [D4,D6] |
| Open chat (long) | needs work [D1,D7] | needs work [D1,D7] | needs work [D1,D7] | needs work [D2,D7] | **needs work [D3]** | needs work [D7] | needs work [D5,D6] | needs work [D4,D6] |
| Composer (idle) | needs work [D1,D17] | needs work [D1,D17] | needs work [D1,D17] | needs work [D2] | **needs work [D3]** | good | good | good with max width [D4] |
| Composer (typing) | needs work [D1,D17] | needs work [D1,D17] | needs work [D1,D17] | needs work [D2] | **needs work [D3]** | good | good | good with max width [D4] |
| Composer (recording) | needs work [D1] | needs work [D1] | needs work [D1] | good | good | good | good | good |
| Attachment menu | n/a | n/a | n/a | n/a | n/a | n/a | n/a | n/a |
| Message actions menu | needs work [D9] | needs work [D9] | needs work [D9] | **needs work [D8]** | **needs work [D3,D8]** | needs work [D8] | needs work [D8] | needs work [D8] |
| Search | needs work [D15] | needs work [D15] | needs work [D15] | not captured [D8] | not captured [D8] | not captured [D8] | not captured [D8] | not captured [D8] |
| New chat | needs work [D16] | needs work [D16] | needs work [D16] | not captured [D8] | not captured [D8] | not captured [D8] | not captured [D8] | not captured [D8] |
| Group chat | needs work [D17,D26] | needs work [D17,D26] | needs work [D17,D26] | needs work [D2] | **needs work [D3,D26]** | needs work [D26] | needs work [D5,D6] | needs work [D6,D4] |
| Group info / shared media | unreachable [D26] | unreachable [D26] | unreachable [D26] | unreachable | unreachable [D26] | unreachable [D26] | needs work [D5,D6] | needs work [D6] |
| Contacts | needs work [D19,D13] | needs work [D19,D13] | needs work [D19,D13] | needs work [D19] | needs work [D19] | needs work [D19] | needs work [D19] | needs work [D19] |
| Calls list | needs work [D24] | needs work [D24] | needs work [D24] | needs work [D24] | needs work [D24] | needs work [D24] | needs work [D24] | needs work [D24] |
| Pre-call dialog | good | good | good | good | good | good | good | good |
| 1:1 call (ringing) | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] |
| 1:1 call (active) | needs work [D10,D12] | needs work [D10,D12] | needs work [D10,D12] | needs work [D10,D12] | needs work [D10,D12] | needs work [D10,D12] | needs work [D10] | needs work [D10,D12] |
| 1:1 call (weak) | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] |
| Group call 2 tiles | needs work [D10,D11] | needs work [D10,D11] | needs work [D10,D11] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10,D11] |
| Group call 4 tiles | needs work [D10,D11] | needs work [D10,D11] | needs work [D10,D11] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] | needs work [D10] |
| Group call 8 tiles | **needs work [D10,D11]** | **needs work [D10,D11]** | **needs work [D10,D11]** | needs work [D10,D11] | needs work [D10,D11] | needs work [D10,D11] | needs work [D10,D11] | needs work [D10,D11] |
| Status / stories | needs work [D19,D21] | needs work [D19,D21] | needs work [D19,D21] | needs work [D19] | needs work [D19] | needs work [D19] | needs work [D19] | needs work [D19] |
| Settings (5 tabs) | needs work [D19] | needs work [D19] | needs work [D19] | good layout [D19] | good layout [D19] | good layout [D19] | good layout [D19] | good layout [D19] |
| Admin | needs work [D20,D21] | needs work [D20,D21] | needs work [D20,D21] | needs work [D20] | needs work [D20] | needs work [D20] | needs work [D20] | needs work [D20] |
| Install prompt | absent [D21] | absent [D21] | absent [D21] | absent | absent | absent | absent | absent |

Notes on cells marked "good": the layout does not break and no target or text
size fails at that size. It does not mean the screen is finished — type, colour
and depth issues (D13, D19) apply on every size.

## Defects found

### Layout and shell

- **D1 — Empty band under the composer and no top safe area.** Every phone chat
  leaves ~70 CSS px of empty space between the composer and the tab bar, and the
  chat header / screen top does not use `env(safe-area-inset-top)` (only the
  tab bar and call/toast overlays use safe-area insets today).
- **D2 — Breakpoints follow width only.** At 844×390 (phone landscape) the app
  switches to the 768 px three-pane layout: rail 224 + list 330 leaves a broken
  chat column with a 3-line placeholder and "R…/se…" header. At 640–767 px there
  is still no tablet pattern.
- **D3 — 768 px tablet is broken.** Rail 224 + list 330 leaves ~214 px for the
  chat: the header cuts the peer name to "RK" and status to "L", the composer
  textarea renders one letter per line, the voice hint wraps to six lines, and
  the message actions menu runs off the right edge.
- **D4 — Ultra-wide desktop chat is not constrained.** At 1920 px the chat
  column is ~1090 px wide with a huge empty middle; sent bubbles sit against the
  right edge and nothing is centred or capped.
- **D5 — Laptop right panel squeezes the chat and cuts its own cards.** At
  1280 px the chat is ~425 px wide because the 300 px details panel appears;
  inside the panel the Details card is sliced ("Encryption at rest" cut) and the
  group cards show empty headers only. At 1024 px the panel is hidden, so group
  info and shared media cannot be opened at all.
- **D6 — Right panel touches the viewport edge, group cards clipped.** On both
  1280 and 1920 the panel's last card meets the right edge with no gutter, and
  the group admin cards render only their headings with content cut mid-row.

### Chat, thread, composer

- **D7 — Thread spacing after restore.** On 360/390/768 the open thread shows a
  large blank gap between the last normal message and the next bubbles (spacer
  or windowing calculation), and the view is not reliably anchored to the newest
  message when a long thread loads.
- **D8 — Message actions menu is a pointer trap at ≥ 640 px.** Focus stays on
  `<body>` (the focus effect runs while the menu is `visibility: hidden`), so
  Escape and Tab are ignored; the full-screen `z-[90]` backdrop then blocks every
  click until the user taps the backdrop. Reproduced at 1280×800. This is what
  stopped the Search and New chat captures at 844–1920 px.
- **D9 — Phone message sheet is clipped.** At 360 px the sheet extends past the
  right edge (no right radius), sits on top of the composer and tab bar, and the
  composer shows faintly through it.
- **D17 — Phone chat header is crowded.** Back "Chats" (40 px), Search (36 px),
  New chat (36 px) and two 44 px call buttons compete with the title in 360 px;
  a group title is cut to "THE WAR …".
- **D18 — Chat list row grid is incomplete.** No pin or mute indicators are
  rendered, timestamps use wide-tracked mono AM/PM, the sign-out icon is 32 px,
  and Search / New chat are 36 px icons.
- **D26 — Group info and shared media are desktop-only.** On phones and tablets
  there is no entry point; group admin and shared media only exist in the ≥ 1280
  right panel.

### Calls (visual only; logic untouched)

- **D10 — Call surfaces are see-through.** The overlay background
  `rgba(5,3,10,0.94)` lets the chat list, thread and composer show through in
  1:1 and group calls, most clearly on desktop (the "Choose a conversation"
  card shows through the group tiles). The self-view tile sits over the chat
  and composer behind it.
- **D11 — Group call grid.** 8 tiles use a 3×3 grid with one empty cell; at
  360 px each tile is narrow, tile names truncate and "Mic off" wraps into the
  name row; the grid does not adapt for 1 / 2 / 3–4 / 5–9 as required.
- **D12 — 1:1 active call field.** With no remote video the middle is an empty
  translucent field with only the name, timer and quality in the centre;
  controls are 44 px and correct but look small on 1920.

### Visual system

- **D13 — Type and density.** Three families (Cinzel, Space Grotesk, JetBrains
  Mono) loaded from Google Fonts (external requests) and used as: all-caps serif
  display for nearly every heading and some buttons, wide-tracked mono uppercase
  for every label/eyebrow/time. Screen titles vary (20/22/24/28 px) and every
  screen has a lore eyebrow above a second eyebrow inside each panel ("The
  creed / Settings", "The creed / Profile"). It reads as a themed demo, not a
  product.
- **D19 — Surface noise and background bleed.** Cards combine chamfered corners,
  a border, an inner glow and two headings; the monolith art shows through the
  translucent panels behind settings, contacts and empty states; on phones the
  Settings tab row auto-scrolls so a label is cut in half with no scroll cue.
- **D14 — Sign in / Register.** "Sign in" is shown twice (tab and submit), the
  mode tabs are 40 px tall, Show password is 48×17 px, Forgot password is 33 px
  tall, and the Register submit sits below the fold at 360×740.
- **D15 — Search modal.** Input has a double gold border, "Only this chat"
  wraps to three stacked lines, the modal floats mid-screen with a large empty
  body and a 30 px Close target; no phone bottom sheet.
- **D16 — New chat modal.** Input adornment/border overlaps, large empty result
  area, lore title "Seek a titan".
- **D20 — Admin and small controls.** Admin filter pills are 32 px tall on two
  rows, "Messages · 7D" day line is clipped, "Look up" is 40 px; Calls
  "Refresh" is 32 px; several call/reaction chips are 32×23 px.
- **D21 — States.** No install prompt exists. Calls, Contacts, Status and Admin
  have no skeleton, and no retry action on error; the empty Status card is a
  large blank panel.

### Native feel and motion (phone)

- **D22 — Navigation is not a stack.** Back from a chat only uses the header
  arrow; there is no slide transition between list → chat → details and the
  system back gesture / browser back does not close the chat first.
- **D23 — Touch and install details.** No `touch-action: manipulation`,
  `overscroll-behavior`, or tap-highlight/selection control on controls;
  `theme-color` is set but `color-scheme` is only in CSS; installed-mode status
  bar/splash/icon not checked.

## Not captured in Step 0

| Item | Why | Plan |
| --- | --- | --- |
| Photo, video, voice note bubbles, reply and reactions | Media upload needs the S3 stack (not running locally); seeded reply/reaction rows were below the captured scroll range because of D7 | Capture in WP-P2/P7 with the local stack |
| Composer attachment menu | It does not exist: the + button opens the OS file picker directly | Add or document in WP-P2 |
| Search / New chat at 844–1920 | Blocked by D8 | Re-capture after WP-P2 |
| Story viewer | No story seeded in this run | Capture in WP-P7 |
| Group info forms (editing, invites, members) | Right-panel cards are clipped (D6) | Capture in WP-P4/P7 |
| Keyboard open on phone | Headless Chromium has no on-screen keyboard; `visualViewport` is simulated only | Real-phone test script (WP-P7) |
| Installed (standalone) mode, notch, home bar | Needs a real device or device emulation | Real-phone test script (WP-P7) |
| Lighthouse | Not run in Step 0 | Run in WP-P6 on the sign-in page only; see below |

WP-P7 closed the Search and New chat gap: both were captured at all eight sizes
after WP-P2 fixed D8. The story viewer, a real on-screen keyboard and the
installed (standalone) mode are still not captured; the 10-step real-phone
script at the end of this file covers them.

## Package status

| Package | State | Items fixed | Notes |
| --- | --- | --- | --- |
| WP-P1 phone shell | Done (`feat/wp-p1-phone-shell`) | D1 (empty band under the phone composer, top/side safe areas), D2 landscape phone keeps the single-pane layout, D22 (chat is a step in browser history, slide-in from the right), D23 (touch rules, dark colour scheme) | Keyboard path uses `visualViewport`; only simulated in headless Chromium. Still open: tablet pattern and D3 at 768 px (WP-P4). |
| WP-P2 chat | Done (`feat/wp-p2-chat`) | D8 (message actions menu takes focus and closes on Escape/Tab at ≥ 640 px), D7 (actions button no longer reserves a 44 px row, first day divider has no top margin, thread re-pins while media loads), D9 (phone message sheet is full width, opaque, docked to the bottom edge), D17 (phone chat header: back, title, details, calls only; group title fits at 360 px), D18 (44 px sign-out/search/new in the list, plain tabular timestamps, mute marker), D15 (search as a phone sheet, single input border, one-line "Only this chat", 44 px close, no empty body), D16 (new chat as a phone sheet, "New conversation" title, no empty hole), D26 entry on phone (Chat details sheet opens the existing panel), attach menu (Photo or video / Document or audio), fixed aspect ratios for photo and video bubbles. Owner requests: dark band under the chat header cut to 12 px, dock hidden while a chat is open on the phone layout (composer takes the bottom inset). | Pin marker for a conversation is not added: the data model has no conversation pin (only message pins). The details sheet reuses `PeerPanel`, so the D6 card clipping stays until WP-P4. Headless Chromium only: no real-phone keyboard run yet. |
| WP-P3 calls | Done (`feat/wp-p3-calls`) | D10 (direct and group call surfaces are opaque, self-view tile is black, controls bar is solid, overlays clear the phone safe areas), D11 (group grid plan for 1 / 2 / 3–4 / 5–9 tiles with no empty cell: portrait phone 2 columns, short landscape up to 5 columns, wide up to 3; 8 tiles are 2-2-2-2 / 4-4 / 3-3-2; a tile name truncates and the mic-off / sharing markers are icons with screen-reader words, no wrap), D12 (1:1 field gets an opaque stage with a radial backdrop, larger avatar and name on wide screens, and controls grow to 64 px at `sm` and 80 px at `lg`; phone controls stay 56 px). Layout only: no call logic, API or DB change. | No real connected call in this VM (no ICE candidates, no LiveKit): states were set in the call stores, as in Step 0. Safe-area padding was not tried on a real notch. Calls list (D24/D20) and the pre-call dialog are unchanged. |
| WP-P4 wide layout and consistency | Done (`feat/wp-p4-wide-layout`) | D3 (768 px tablet: the rail is a 72 px icon strip below `xl` and the list is 280 px at `md` / 320 px at `xl`, so the chat pane is 416 px instead of 214 px; header title and composer fit, textarea 208 px). D4 (chat header, thread and composer share one 840 px centred column; at 1920 the thread is 840 px, not 1090 px). D5 (the details panel docks only at 1536 px and up; at 1024–1535 the header details button opens the 360 px sheet, so the 1280 laptop chat keeps 736 px). D6 (`Panel` is `shrink-0`, so cards in a scrolling column keep their height and scroll instead of clipping to their headers; the docked panel is 320 px with 16 px padding). D26 (group info and shared media open by sheet on phone, tablet and laptop). Breakpoints (768, 1024, 1280 and 1536 all need height ≥ 500 px, so a short window keeps the phone layout; `sm` 640 is the only width-only step). Consistency: every `Button` is at least 44 px, Status has one gold action, Calls and Status use the same centred `max-w-3xl` column as Contacts, the group header says “N members”, the composer placeholder is “Message…” and never wraps, the voice/Enter hint shows from `lg`. | Headless Chromium only: no real tablet, no on-screen keyboard. The tablet rail is icon-only; its items keep tooltips and names. Layout only: no API, DB or call-logic change. |
| WP-P5 visual system | Done (`feat/wp-p5-visual-system`) | D13 (two self-hosted latin fonts only: Space Grotesk for titles/UI and JetBrains Mono for data, 53,720 B together; Cinzel and every Google Fonts link removed; one `text-title` 1.5rem size for screen and panel headings; labels, buttons, tabs and timestamps are sentence case and no longer wide-tracked). D14 (sign-in tabs removed: each form has a plain heading and a 44 px switch link under the form; Forgot password and the password Show/Hide toggle are 44 px; the big marketing headline is hidden below `sm`, so the register button sits at 556–605 px in a 360×740 viewport without scrolling). D19 (`.glass`, `.glass-heavy` and the new `.surface` are opaque `--panel` #0d0817 / `--panel-raised` #120c1d with a 12 px radius, no blur, no inner glow and no chamfer; Panel and Modal lose the eyebrow, the highlight line and the chamfer; Settings tabs wrap instead of scrolling sideways; empty states on Calls, Status and Chats use opaque cards). D20 (Admin filters are a 2-column grid on phones and wrap on wide; stat-card day counts wrap instead of truncating; reaction chips are 44×44; “Forwarded” is sentence case; small text buttons gained 44 px targets). Wordmark component and `lib/brand.ts`; `docs/DESIGN-TOKENS.md` updated. | Headless Chromium at 360×740, 1280×800 and 1920×1080 only: no real phone, no screen reader. The latin subset only covers Latin text; other scripts fall back to system fonts. Chat bubbles keep their chamfered corner. No API, DB or call-logic change. |
| WP-P6 states, motion and Lighthouse | Done (`feat/wp-p6-states-motion`) | D21: one shared `SkeletonRows` / `SkeletonBlock` replaces the plain loading text on Calls, Contacts, Status, Admin and the chat list; each of the four screens shows an alert and a 44 px "Try again" retry (also when rows are already on screen), and the empty-state cards no longer sit under a failed load. An in-app install card listens for `beforeinstallprompt` (captured at app start in `lib/install.ts`), offers Install / Not now (both 44 px), remembers Not now per device and hides itself in standalone mode; `sw.js` answers navigation fetches so Chrome can offer install. Optimistic send: the row still appears before the server answers, now rises in over 260 ms with a spinning sending glyph; the chat header says "You are offline" once. Motion: the in-app Reduced motion switch now also sets Framer Motion to `always` and stops every CSS animation/transition (`.reduce-motion *`); the OS setting stops the skeleton pulse and pane slide. Lighthouse groundwork: `AppShell` and `JoinGroupScreen` are lazy-loaded behind the existing `LoadingVeil`, the display font is preloaded, a robots.txt allows the sign-in page, and `vite preview` proxies `/v1` for local checks. | Headless Chromium only: the install prompt was triggered with a simulated event; the motion checks were measured, not watched frame by frame. Lighthouse ran once per preset on the sign-in page only. No API, DB or call-logic change. |
| WP-P7 full re-capture | Done (`feat/wp-p7-recapture`) | Full after set in `docs/polish/after/`: 33–34 screens at each of the 8 audit sizes (the phone layouts also have `more`) plus `laptop-wide`, including the new `attach-menu`, `chat-details` and `media-gallery`, the install card (simulated event) and the phone keyboard simulation; the WP-P6 loading, error and optimistic-send states were re-captured at `phone-small` and `laptop`. 320 shots in total; see "WP-P7 full re-capture" below. | Headless Chromium only. Call states are set in the stores, the install event is simulated, and no media bubble or story viewer is in the set (no S3 bucket or seeded story in this run). The 10-step real-phone script was added but has not been run. |

After screenshots for WP-P1 are in `docs/polish/after/` with the same
`<size>__<screen>.jpg` names as `before/`. `phone__chat-keyboard-sim.jpg` has no
before shot: headless Chromium has no on-screen keyboard, so a stub
`visualViewport` of 500 px stands in for one. The headless check measured a
0 px gap between the phone composer and the tab bar at 360×740, 390×844,
430×932 and 844×390 (was ~96 px), no horizontal overflow at any size, Back
closing the chat and Forward reopening it at the four phone sizes, and no
history entry pushed on the wide layouts. `tablet-portrait__chat-short.jpg` is
kept in `after/` to show that the 768 px chat column (D3) is unchanged until
WP-P4. Missed-call bubbles in the shots are test data, as in `before/`.

WP-P2 after screenshots (same folder): `phone-small__chat-list-full`,
`phone-small__chat-short`, `phone-small__chat-long`, `phone-small__attach-menu`,
`phone-small__message-sheet`, `phone-small__group-chat`,
`phone-small__chat-details`, `phone-small__search`, `phone-small__new-chat`,
`phone__chat-short`, `phone__chat-keyboard-sim`, `laptop__search` and
`laptop__message-menu`. The headless check at 360×740 and 390×844 measured: the
dock is hidden while a chat is open and back on the list; the composer ends at
the bottom edge (740 / 844, and 500 with the stub keyboard); the band under the
chat header is 12 px; gaps between bubbles are 10 px (37 px where a reply or
reaction row sits in between); the long thread opens 0 px from the newest row;
"The War Room" is not clipped at 360 px; all header controls are 44×44; search,
new chat and the message menu sheets end at the bottom edge with no sideways
overflow; `Only this chat` is one 44 px row on the laptop; and on the laptop the
floating menu is visible before it takes focus, has focus on "Reply", closes on
Escape and Tab, and returns focus to the actions button. The details sheet
shows `PeerPanel` (Details, Group info, Members, Invite links, Quiet, Exit,
Shared media, The ward); the card clipping seen there is D6 (WP-P4).

WP-P3 after screenshots (same folder): `phone-small__call-active`,
`phone-small__call-ringing`, `phone-small__call-weak`,
`phone-small__group-call-2`, `phone-small__group-call-4`,
`phone-small__group-call-8`, `phone__call-active`, `phone__group-call-8`,
`phone-landscape__call-active`, `phone-landscape__group-call-8`,
`laptop__call-active`, `laptop__group-call-8`, `desktop__call-active`,
`desktop__group-call-2`, `desktop__group-call-4`, `desktop__group-call-8`.
The headless check at 360×740, 390×844, 844×390, 1280×800 and 1920×1080
measured: both call overlays paint `rgb(5, 3, 10)` (no chat shows through) and
no sideways overflow; the self-view tile is `rgb(0, 0, 0)` and is 128×73 at
360 px; group rows are 1-1 / 2-2 / 2-2-2-2 for 2 / 4 / 8 tiles on a portrait
phone, 4-4 for 8 tiles at 844×390, and 2 / 2-2 / 3-3-2 for 2 / 4 / 8 tiles on
the laptop and desktop; tile names are not clipped in any captured tile, the
name/mic chip is one 20–22 px line, and every tile fills its row (no empty
cell). Controls grow from 56 px (phone) to 64 px (`sm`) to 80 px (`lg`).

WP-P4 after screenshots (same folder): `phone-small__chat-short`,
`phone-small__group-chat`, `phone-small__chat-details`,
`tablet-portrait__chat-short`, `tablet-portrait__group-chat`,
`tablet-portrait__chat-details`, `tablet-landscape__chat-short`,
`tablet-landscape__group-chat`, `tablet-landscape__chat-details`,
`laptop__chat-short`, `laptop__group-chat`, `laptop__chat-details`,
`laptop__calls`, `laptop__status`, `laptop-wide__chat-short`,
`laptop-wide__group-chat` (the 1536 px viewport where the panel docks),
`desktop__chat-short`, `desktop__group-chat`, `desktop__calls`,
`desktop__status`. The headless check measured:

- 768×1024: rail 72 px (icon strip), list 280 px, chat pane 416 px, header column
  376 px, thread 368 px, composer column 384 px, textarea 208 px, title not
  clipped, no sideways overflow. Details sheet 359 px wide, 8 cards 134–293 px
  high, none clipped, the aside scrolls.
- 1024×768: rail 72 px, list 280 px, chat pane 672 px, header column 632 px,
  textarea 464 px.
- 1280×800: rail 224 px, list 320 px, chat pane 736 px (was ~425 px with the
  docked panel), header column 696 px, textarea 528 px, no docked panel; the
  details button opens the sheet (same 359 px, 8 cards, none clipped). Calls
  header column 768 px, Refresh 44 px; Status has one gold button (`New story`).
- 1536×900: rail 224 px, list 320 px, docked panel 320 px, chat pane 672 px;
  all 8 group cards not clipped.
- 1920×1080: rail 224 px, list 320 px, chat pane 1056 px; header column, thread
  and composer column all 840 px and centred (left 652, right 1492); docked
  panel 320 px with 16 px padding; Calls/Status header column 768 px; no
  sideways overflow.
- 360×740, 640×844 and 1280×420 (short window): phone layout, bottom dock,
  Back closes the chat, no sideways overflow. All details cards unclipped.

WP-P5 after screenshots (same folder): `phone-small__sign-in`,
`phone-small__register`, `phone-small__settings-profile`,
`phone-small__settings-privacy`, `phone-small__settings-notifications`,
`phone-small__settings-appearance`, `phone-small__settings-devices`,
`phone-small__chat-short`, `phone-small__group-chat`,
`phone-small__contacts`, `phone-small__calls`, `phone-small__status`,
`phone-small__search`, `phone-small__new-chat`, `phone-small__admin`,
`laptop__sign-in`, `laptop__register`, `laptop__settings-profile`,
`laptop__settings-privacy`, `laptop__settings-notifications`,
`laptop__settings-appearance`, `laptop__settings-devices`,
`laptop__chat-short`, `laptop__group-chat`, `laptop__contacts`,
`laptop__calls`, `laptop__status`, `laptop__search`, `laptop__new-chat`,
`laptop__admin`, `desktop__sign-in`, `desktop__settings-profile`,
`desktop__settings-notifications`, `desktop__settings-appearance`,
`desktop__chat-short`, `desktop__group-chat`, `desktop__contacts`,
`desktop__calls`, `desktop__status`, `desktop__admin`. The headless check
measured:

- Fonts: the sign-in page requests only `/fonts/space-grotesk-latin.woff2` and
  `/fonts/jetbrains-mono-latin.woff2`; no other host is contacted for fonts;
  both families report loaded. Files are 22,288 B + 31,432 B = 53,720 B.
- Sign in at 360×740: no tabs, heading “Welcome back”, the big masthead `h1` is
  hidden, the panel is `rgb(18, 12, 29)` with `backdrop-filter: none` and a
  12 px radius; Show (47×44), Forgot password (150×44) and Create account
  (122×44) are at least 44 px high; Sign in ends at 505 px.
- Register at 360×740: first field starts at 482 px, Create account ends at
  682 px, so the submit button and the Sign in switch link fit in the viewport
  without scrolling (measured after the masthead was hidden below `sm`).
- Settings at 360 px: the five tabs wrap into two rows (Profile / Privacy /
  Notifications, then Appearance / Devices), all 44 px high, none clipped, no
  `overflow-x`, no horizontal overflow; at 1280 and 1920 they stay on one row.
- Chat: both seeded reaction chips (🔥 1, 👍 1) are 44×44; received bubbles paint
  `rgb(20, 16, 32)` with no blur; panels are opaque with a 12 px radius and no
  `clip-path`.
- Admin: report filters are a 2-column grid on 360 px; “Messages · 7d” and
  “Calls · 7d” day counts wrap in their cards and are not clipped.
- No text under 12 px on any captured screen at any of the three sizes, and no
  horizontal page overflow.

Not captured in this run: calls overlay and story viewer/composer with the new
type, short window and the tablet sizes (they are re-captured in WP-P7). The
Docs page (`DesignSystem.tsx`) is not routed and not part of the app.

WP-P6 after screenshots (same folder): `phone-small__install-prompt`,
`phone-small__optimistic-send`, `laptop__install-prompt`,
`laptop__optimistic-send`, and for both `phone-small` and `laptop`:
`<size>__calls-loading`, `<size>__contacts-loading`,
`<size>__status-loading`, `<size>__admin-loading`, `<size>__calls-error`,
`<size>__contacts-error`, `<size>__status-error`, `<size>__admin-error`.
The headless check (production build on `vite preview` at 4173 with the local
API and seeded accounts; 360×740 and 1280×800) measured:

- Loading skeletons: Calls, Contacts, Status and Admin show 12–20 placeholder
  blocks (`rgb(18, 12, 29)`, 6 px bars, round 40 px avatars, `skeleton-pulse`
  1.6 s) with a polite status label ("Loading calls", "Loading contacts",
  "Loading stories", "Loading reports"); Admin also shows four stat-card
  placeholders and no em dash while loading.
- Error states: each failed screen shows a `role="alert"` message and a
  `Try again` button 83×44 px (`min-height: 44px`); clicking it against the
  live API cleared the alert on all four screens at both sizes. No
  horizontal overflow and no text under 12 px in any captured state.
- Install prompt: dispatching a simulated `beforeinstallprompt` event showed
  the "Install VoidLink" card above the chat list with 64×44 Install and
  78×44 Not now buttons; Not now hid the card (the choice is stored in
  `voidlink:install-dismissed`). This was a simulated event — the real
  browser install prompt was not seen in this VM.
- Optimistic send: with the network set offline, the chat header read "You
  are offline" and a sent line appeared at once as a `temp-…` bubble with the
  `message-enter` class (260 ms), a spinning sending glyph and the "Sending"
  status, pinned to the bottom. Reconnecting replaced it with the server row
  (no `message-enter`, status "Sent") at both sizes.
- Motion: with the OS reduced-motion setting the skeleton pulse is `none`
  and `.pane-enter` runs in 0.01 ms; with the in-app Settings → Appearance →
  Reduced motion switch on, the root gains `.reduce-motion`, the skeleton and
  message-enter probe rules run in 0.01 ms and the switch was turned back off
  after the check.
- Lighthouse 12.2.1 (headless Chromium, production build, sign-in page only,
  one run per preset; summary in `docs/polish/lighthouse.json`):

| Preset | Performance | Accessibility | Best practices | SEO | FCP | LCP | TBT | Weight |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mobile, before | 85 | 100 | 96 | 92 | 2.2 s | 2.8 s | 360 ms | 256 KiB |
| Mobile, after | 89 | 100 | 96 | 100 | 1.9 s | 2.3 s | 360 ms | 197 KiB |
| Desktop, before | 100 | 100 | 96 | 92 | 0.5 s | 0.6 s | 30 ms | 256 KiB |
| Desktop, after | 100 | 100 | 96 | 100 | 0.4 s | 0.5 s | 20 ms | 197 KiB |

The sign-in entry script is 97 KiB gzip instead of 156 KiB because the
signed-in shell (`AppShell`, 60.8 KiB gzip) and the invite page now load on
demand; a font preload and `public/robots.txt` (`Allow: /`) closed the SEO
gap. Best practices stays 96: the anonymous page probes `/v1/auth/refresh`
once and Chromium logs the 401. The before run had no API behind the preview
(500). The after numbers are the final run on the build produced by
`npm run verify`; an earlier run of the same bundle scored mobile performance
87 with TBT 400 ms (desktop TBT 40 ms), so treat the score as ±2 and TBT as
noise on this VM. Not run on the signed-in app, on a real phone, or with a
real install prompt.

## WP-P7 full re-capture

Run on 2026-12-29 in headless Chromium (Playwright) against the local dev stack
(Vite + API + seeded accounts). Every shot in `docs/polish/after/` now comes
from this run, with the same `<size>__<screen>.jpg` names as `before/`.

- **Sizes:** the 8 audit sizes (phone-small, phone, phone-large,
  phone-landscape, tablet-portrait, tablet-landscape, laptop, desktop) plus
  `laptop-wide` 1536×900 for the docked details panel.
- **Screens at every audit size (33–34 each):** sign-in, register,
  install-prompt, chat-list-full, search, new-chat, chat-short, chat-long,
  composer-typing, attach-menu, message-menu, composer-recording, chat-details,
  pre-call, call-ringing, call-active, call-weak, group-call-2, group-call-4,
  group-call-8, group-chat, contacts, calls, status, media-gallery,
  settings-profile, settings-privacy, settings-notifications,
  settings-appearance, settings-devices, welcome, chat-list-empty and admin.
  The four phone-layout sizes (360, 390, 430 and 844×390) also have `more`;
  `laptop-wide` has the same 33 screens without `more`.
- **Extra WP-P6 states at phone-small and laptop:** optimistic-send, plus
  calls, contacts, status and admin `-loading` and `-error` (9 states each,
  18 shots).
- **Keyboard simulation:** `phone__chat-keyboard-sim` with the stub
  `visualViewport` at 500 px.
- **Counts:** 320 fresh shots (268 audit-size, 33 laptop-wide, 18 states, 1
  keyboard). 0 capture errors. The DOM probe found 0 horizontal document
  overflow and 0 controls outside the viewport in every shot, and 0 text under
  12 px. It flagged text overflow on the Register submit button at
  phone-landscape, tablet-landscape and laptop: that is the decorative
  `.sweep` overlay's wide inner box, not a real clip (the button label fits,
  and the Password label is one 18 px line). `phone-small__message-sheet.jpg`
  from WP-P2 was removed because the same sheet is now
  `phone-small__message-menu.jpg`.
- **Method limits:** call states are set in the call stores (this VM gathers no
  ICE candidates and has no LiveKit); the install card comes from a simulated
  `beforeinstallprompt` event; the keyboard shot uses a stub `visualViewport`.
  No media bubble, story viewer or shared-media item is in the set: this run
  had no S3 bucket and no seeded story. The thread shots show "Queued offline
  …" messages from the optimistic-send checks; that is test data. Nothing was
  seen on a real phone.

## Light theme browser audit (WP-L L1–L2)

Run on 2026-12-29 in headless Chromium (Playwright) against the local dev stack
(Vite + API + embedded S3) with the seeded accounts, a seeded photo and voice
note, and one extra seeded text story. The probe measured dark surfaces, WCAG
AA text contrast (4.5:1, or 3:1 for large text), horizontal overflow, controls
outside the viewport and text under 12 px.

- **Coverage:** 33 screens on the phone layout (including More) and 32 on the
  laptop layout, each in dark and light: 130 captures. The set includes admin,
  photo lightbox, story composer, story viewer and story views. The theme was
  switched before each capture in the same session.
- **Result:** 0 page errors; 0 horizontal overflow, 0 clipped controls and 0
  text under 12 px. Light theme: 0 dark surfaces and 0 low-contrast text in all
  65 captures, including the lightbox and the story screens. Dark theme: 0
  low-contrast text; dark surfaces there are expected.
- **Fixed from this audit and the L2 review:**
  - Media filter chip "All" was 4.37:1 (gold `#7F6411` on the 10% purple tint
    over `#F6F2FB`). Light `--tint-purple` is now 6% and `light.css` deepens
    the active-chip label to `#6B520A`; a regression test checks that label on
    all four light surfaces.
  - L2 dark leftovers: StoryViewer root `#05030A`, dark caption gradient, dark
    text-story gradients and the dark views sheet; StoryComposer white swatch
    ring; Lightbox `rgba(3,2,6,0.94)` scrim. They now use `--void-black`,
    `--story-*`, `.story-caption`, `--panel-raised` and `--viewer-scrim` in
    both themes. The remaining dark utility fills (`#0B0710`, `#090510`,
    `#05030A`) also map to light panels in `light.css`.
- **Evidence:** the audit pair set is in `docs/polish/light/audit/`. The L4
  set below covers the same screens at all seven sizes.
- **Limits:** only an own text story, one seeded photo and one seeded voice
  note; no image or video story and no multi-user story views. PDF files have
  no in-app preview (the file row opens a new tab). Nothing was seen on a real
  phone.

## Light theme L4 full re-capture (both themes)

Run on 2026-12-30 in headless Chromium (Playwright) against the local dev stack
with the embedded S3 store and the seeded accounts. Each screen was captured
in dark and light at the same size. The theme is switched before each shot, and
CSS transitions are disabled for the capture: headless Chromium does not paint
frames while idle, so a colour transition could stay frozen at the previous
theme's colours in a screenshot. The first run showed that in the composer and
rail labels at 1920 px; the final set has no transition artefacts.

- **Sizes:** 360×740, 390×844, 430×932, 768×1024, 1024×768, 1280×800 and
  1920×1080.
- **Screens:** 38 on the three phone layouts (the 37 common screens plus More)
  and 37 on tablet, laptop and desktop, each in both themes. The set includes
  admin, welcome, empty chat list, install prompt, call states, lightbox, story
  composer, story viewer and story views. The WP-P6 states (optimistic send;
  calls, contacts, status and admin loading and error) are included at 360 and
  1280, and the keyboard simulation at 390.
- **Counts:** 562 shots in 281 dark/light pairs: 524 from the seven sizes, 36
  state shots and 2 keyboard shots. 0 capture errors.
- **Probe:** 0 horizontal document overflow and 0 text under 12 px in every
  shot. The Register submit button (decorative sweep overlay) and the desktop
  chat's Open photo button (6 px of decorative inner box) raise text-overflow
  flags; no visible text label is clipped. The probe first found one control
  outside the viewport at 1920 in the chat screens: the voice note's "Playback
  speed 1x" button in the right-hand Shared media panel sat at x 1901–1925
  (about 5 px past the right edge) in both themes. That layout clip was fixed
  afterwards in `VoiceNote` (container-capped width and a shrinkable waveform);
  see `docs/KNOWN-GAPS.md`. The 74 desktop screen JPEGs in this set (37 screens
  in both themes) were then re-captured with 0 clipped controls, 0 overflow and
  0 text under 12 px; the desktop state JPEGs were not re-captured.
- **Method limits:** same as WP-P7: call states are set in the stores, the
  install card comes from a simulated event, and the keyboard uses a stub
  `visualViewport`. Media and story data are one own text story plus one seeded
  photo and voice note. Nothing was checked on a real phone.
- **Evidence:** `docs/polish/light/<size>__<screen>__<theme>.jpg`; the L1–L2
  audit pair set is in `docs/polish/light/audit/`.

## Order of work from this audit

1. **WP-P1** shell: safe areas, empty band (D1), keyboard/visualViewport,
   breakpoints by width and height (D2), phone stack and transitions (D22), touch
   rules (D23). — **done** (see Package status).
2. **WP-P2** chat: fix D8 first, then D7, D9, D17, D18, D15, D16, D26 entry on
   phone, attachment menu, media bubbles with fixed aspect ratios. — **done**
   (see Package status).
3. **WP-P3** calls: D10, D11, D12 (layout only). — **done** (see Package status).
4. **WP-P4** tablet/laptop/desktop: D3, D4, D5, D6, D26, breakpoints at
   639/640 and 1023/1024. — **done** (see Package status).
5. **WP-P5** visual system: D13, D14, D19, D20, self-hosted fonts (≤ 100 KB,
   ≤ 2 families), wordmark/brand constant, tokens doc. — **done** (see Package
   status).
6. **WP-P6** D21, skeletons, optimistic send, motion, Lighthouse. — **done**
   (see Package status).
7. **WP-P7** full re-capture into `docs/polish/after/`, update this table, add
   the 10-step phone test script. — **done** (see Package status and the
   script below).

## Owner inputs (real phone)

Three screenshots came in before WP-P2: **chat list, status and open chat**.
They were used as the WP-P2 defect list:

- Open chat: the dark band under the header (about 30 px) is now 12 px; the
  dock is hidden while a chat is open, so the composer sits at the bottom edge
  and the thread gets the space back.
- The tall panel with the bell and green bar on the open-chat shot is the
  Android volume slider, not the app.
- Status: "New story" and "Post a story" are two gold buttons for the same
  action; logged for WP-P5/6 (not changed in WP-P2).

Still missing: **composer with the keyboard open, call screen, settings**. The
call screen shot would help WP-P3. Until then, the keyboard path is checked in
headless Chromium with a stub `visualViewport` only.

## Real-phone test script (WP-P7, 10 steps)

Use two phones on the same tailnet, both signed in to the deployed app
(`https://<host>.tailnet.ts.net`). Phone A is the main test phone. Phone B is
the second person. Record the phone model, OS and browser for each run.

| # | Step | Check |
| --- | --- | --- |
| 1 | Open the URL on phone A and sign in. | The page scrolls, does not scroll sideways, and keeps the fields visible with the keyboard open. |
| 2 | Open a chat, then use the system Back gesture. | The chat slides in and Back returns to the list. The dock is hidden in the chat, the composer sits at the bottom edge with no dark gap, and the content clears the notch and home bar. |
| 3 | Open a chat and tap the message box so the keyboard opens. | The composer sits above the keyboard, the newest message stays visible, the dock is hidden, and typing and Send work. |
| 4 | Open a long chat, scroll up and back down, and receive a photo so it loads late. | The thread stays pinned to the newest message and no large blank gap appears. |
| 5 | Long-press a message, then open Search, New conversation and Chat details. | Each sheet is full width, docked to the bottom and above the keyboard. It closes on a backdrop tap and on Back. Long-press does not select text. |
| 6 | Hold the mic, slide left to cancel, then hold and release to preview and send. Allow the microphone. | The hint shows, the slide cancels, the preview plays, and the sent note plays inline. |
| 7 | Send a photo and a video from the attach (+) menu. | The preview shows, the bubbles keep their shape, the lightbox swipes and zooms, and the app returns to the chat with no sideways scroll. |
| 8 | Call phone B (audio and video), then start a group call with a third phone. | The banner rings on B and answering works. Mute, camera, switch and hang up work. Controls are at least 44 px and clear the notch and home bar. The ended note clears after 4 seconds. |
| 9 | Check Calls, Contacts, Status, Admin, all five Settings tabs and Media. Turn on High contrast, then Larger text, check two screens, and turn both off. | There is no sideways scroll, tabs wrap without clipping, text stays readable, and buttons stay reachable. |
| 10 | Install to the home screen and open from the icon. Turn on airplane mode, send a message, turn it off. Close the app on phone B and send a message from phone A. | The icon, splash and status bar are correct and the safe areas hold. Offline shows "You are offline" and the Sending bubble, then delivers after reconnect. Record if a push arrives with the app closed. |

| Step | Phone model / OS / browser | Pass / Fail / Not run | Notes |
| --- | --- | --- | --- |
| 1 | | Not run | |
| 2 | | Not run | |
| 3 | | Not run | |
| 4 | | Not run | |
| 5 | | Not run | |
| 6 | | Not run | |
| 7 | | Not run | |
| 8 | | Not run | |
| 9 | | Not run | |
| 10 | | Not run | |
