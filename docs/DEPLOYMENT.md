# Deployment

How to run VoidLink for friends over HTTPS. The full hosting steps (Docker,
Tailscale, secrets, security pass) arrive in Phase 7. This file starts with the
push test checklist, because push can only be proven over a real HTTPS origin.

## Push notification checklist (prove it over HTTPS)

Push delivery through FCM was accepted by the push service once, but no
notification appeared in Chrome. Treat push as **unproven** until this list
passes on two devices. Do it only on an HTTPS origin (`https://<host>…`),
because a service worker and Push API need a secure context.

Setup, once:

1. Generate VAPID keys: `npx web-push generate-vapid-keys`.
2. Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`
   (`mailto:` address or the HTTPS origin) in the API environment.
3. Serve the web app over HTTPS. For a laptop, use `tailscale serve` (Phase 7).
4. Open the site in Chrome and allow notifications when asked.

Check each line and write down the result:

- [ ] Settings → Notifications shows the switch on and the browser reports a
      subscription.
- [ ] "Send test" shows "sent: 1" in the API log **and** a notification appears
      in the OS notification centre (not only in Chrome's own list).
- [ ] Chrome DevTools → Application → Service Workers shows the worker active
      and not in "waiting".
- [ ] DevTools → Application → Push Messaging → "Test push" reaches the worker
      and logs the payload.
- [ ] With the tab closed, a second account sends a message. The
      notification shows the sender and preview text, and the OS plays sound if
      allowed.
- [ ] Click the notification. The app opens at
      `/?conversation=<id>`, shows that thread, and drops the query from the
      address bar.
- [ ] A mention of the account pushes even with the tab open.
- [ ] A missed call pushes to a closed tab.
- [ ] Quiet hours set for the device zone skip the push inside the window, and
      a push does not arrive when the window ends.
- [ ] Settings → turn off push, or sign out, removes the subscription from the
      server (row gone in `push_subscription`).

Record the browser, OS and the date next to the result. If a line fails, write
the symptom in `docs/KNOWN-GAPS.md` and keep push marked unproven.
