# Usability test: self-run pass

This is a self-run check of the WP2, WP3, WP4a and WP5 changes. It is not a
test with real people. One person (the agent) ran it in a desktop browser
window, not on a phone, and did not use a screen reader.

## Method

- Browser: headless Chromium (Playwright) on a Linux VM, local dev stack
  (Vite + API + embedded Postgres), seeded accounts plus one new account.
- Sizes: 360×800 (phone), 640×400 (same as 200 % zoom on a 1280×800 screen),
  800×360 (phone landscape), 1280×800 (desktop).
- Each task was done by clicking and typing as a user would. The agent read
  the result on screen and in the page text. Screenshots are in
  `docs/usability-test/`.

## Tasks and results

| Task | Result |
| --- | --- |
| Sign in at 360×800 | Two labeled fields; "Sign in" button ends at y≈577, above the fold; no sideways scroll. |
| Create account | Empty and short inputs show plain field errors; one invalid field gets focus (covered by the auth unit test). A valid form goes to the "Save your recovery code" dialog, then the Welcome dialog (added later in WP4b). At 360×800 the "Create account" button now ends at y≈766, fully on the first screen. |
| Welcome dialog | Opens once after sign-up, after the recovery code dialog: "Start here", three numbered steps, "Later" and "Start a chat". |
| Empty home | Says "No conversations yet" with a "Start a chat" button. The button opens the "Seek a Titan" search dialog. |
| Chats list | Five bottom tabs with icon and text: Chats, Calls, Status, Contacts, More. Live region says "Chats screen". Call previews read "Video call · 4s" and "Missed call". |
| Open a thread | Header, call cards, composer all visible. Smallest computed text size is 12 px (97 text nodes checked). |
| Keyboard: first Tab | Focus lands on "Skip to main content" (link to `#main-content`) and it is visible when focused. |
| Contacts: Remove | Opens a confirm dialog: "Remove Rune Kael from contacts?", buttons Cancel and Remove. Cancel closes it. |
| Settings: Save profile | Shows toast "Profile saved." above the tab bar. |
| Offline | Browser offline event shows "You are offline. Messages are saved and sent when you reconnect." within 1.2 s, above the composer. |
| 640×400 and 800×360 | No sideways scroll; bottom tabs stay visible. |
| 1280×800 | Left rail (Chats, Calls, Status, Contacts, More: Media, Settings), chat list, and empty pane "Choose a conversation" with "New conversation" and the getting-started list. No sideways scroll. |

## Issues found in this pass and fixed

1. **Welcome dialog did not show after sign-up.** The flag was set after the
   auth store switched to signed in, so the shell had already mounted. The
   flag is now set inside the register action before the shell mounts
   (`apps/web/src/store/auth.ts`).
2. **Chat list preview said "Call".** `lastMessage` in `ConversationDTO` now
   carries the call kind, status and length, and `previewOf` writes
   "Video call · 35s", "Missed call", "Audio call in progress" and so on
   (`packages/shared/src/events.ts`, server repo/DTO, `apps/web/src/lib/format.ts`).

## Not checked here

- Real phones and touch input, real screen readers, real cameras/mics, real
  ICE/TURN calls, and LiveKit.
- True browser page zoom: 200 % was approximated with a smaller viewport.
- Landscape on a real device, and the app over HTTPS on Tailscale.
- Docker production image rebuild and the smoke script on a live host.
- Long content, slow networks, and more than one person at the same time.

## Account recovery flow (WP4b)

Run in headless Chromium at 360×800 against the local dev stack (Vite, API,
embedded PostgreSQL and S3), with a new account and the seeded admin `rune`.

| Step | Result |
| --- | --- |
| Sign up | The "Save your recovery code" dialog opens with a 16-character code on one line. "Copy code" copies it to the clipboard and changes to "Copied". |
| Dismiss the code | The dialog closes and the Welcome dialog "Start here" opens next. "Later" closes it. |
| Sign out, then reset | "Forgot password?" accepts the code in lower case without dashes and the new password. The app opens with "Your new recovery code" (a different code) and no Welcome dialog. |
| Passwords | Sign in with the old password shows the plain refused sentence. The new password signs in. |
| Admin | As `rune`: More → Admin → look up the account → "New recovery code" asks first, then shows the new code once with a copy button. |
| Admin-issued code | Signing out and resetting with the admin-issued code works and returns another new code. |

Screenshots: `15-recovery-code-360.jpg`, `16-welcome-after-code-360.jpg`,
`17-new-code-after-reset-360.jpg`, `18-admin-confirm-code-360.jpg`,
`19-admin-new-code-360.jpg`.

Issue found and fixed here: at 360 px the code wrapped to a second line after
the third group (`ABCD-EFGH-JKLM-` / `NPQR`). The dialog now uses a smaller
text size and letter spacing below 640 px, so all four groups stay on one line.
