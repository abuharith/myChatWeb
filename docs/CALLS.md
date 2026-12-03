# Calls: local stack, browser suite and CI

The call path is the one part of VoidLink that cannot be verified from a unit
test: it needs a real browser, a real peer connection and, outside loopback, a
TURN relay. This page covers the pieces that make that testable.

## What runs where

| Piece                                                              | Where                                                           |
| ------------------------------------------------------------------ | --------------------------------------------------------------- |
| `npm run test:e2e` (accept, decline, ring-out, badge, video media) | Chromium in `ci.yml` on every PR and push to `main` / `feat/**` |
| `npm run test:e2e:resilience` (signaling drop, screen share)       | `.github/workflows/call-flow-nightly.yml`                       |
| Five repeated runs of the suite, for a flakiness number            | `call-flow-nightly.yml` (daily 03:17 UTC)                       |
| Video call in Firefox and WebKit                                   | `call-flow-cross-browser.yml` (weekly, advisory)                |
| Postgres + coturn + LiveKit                                        | `docker-compose.yml`                                            |

## Media assertions

A running `data-testid="call-timer"` proves the signaling handshake finished, not
that media flows. In development builds `bindCallSocket` exposes
`window.__voidlinkCallDiagnostics()` (see `apps/web/src/store/call.ts`), which
reports the peer connection's state and its inbound/outbound byte and frame
counters. The browser suite polls it in `expectMediaFlowing()`: the accept test
requires inbound audio bytes, the video test requires decoded video frames on
both sides. A call that negotiates but never carries RTP now fails the suite.

The diagnostic hook is behind `import.meta.env.DEV`, so production builds do not
expose it.

## Artifacts

The upload step runs on `failure() || cancelled()`. A timed-out job is cancelled,
not failed, so the older `if: failure()` would have dropped the trace exactly
when a stuck call mattered. Artifacts (`call-flow-traces`) contain
`apps/web/test-results` (trace, video, screenshot) and `apps/web/playwright-report`
(the HTML report). The call-flow test step has a six-minute budget, so a hung
call fails in minutes instead of waiting out the job's 25.

## Local media stack

Docker is not required for the normal suite: Playwright starts an embedded
PostgreSQL and the API itself, and loopback calls work over host candidates.
It is required when you want TURN or group calls:

```bash
docker compose up -d

export TURN_URL=turn:127.0.0.1:3478
export TURN_SECRET=dev-turn-secret
export LIVEKIT_URL=ws://127.0.0.1:7880
export LIVEKIT_API_KEY=devkey
export LIVEKIT_API_SECRET=devsecret-devkey-32-characters

npm run dev -w @voidlink/server
```

`docker/coturn.conf` uses `use-auth-secret` with the same shared secret the
server signs short-lived credentials with; no TURN user list exists.
`docker/livekit.yaml` holds the matching devkey pair. Both are development
defaults and deliberately not secret.

## Screen share and picture-in-picture

Screen share replaces the video sender's track (`RTCRtpSender.replaceTrack`), so
the negotiated m-line is unchanged and no second offer is needed. It is offered
on video calls only; on an audio call there is no video sender to replace. The
browser's own "stop sharing" control is mirrored into the store through the
track's `ended` event. Picture-in-picture is a button on the remote video,
hidden where `document.pictureInPictureEnabled` is false.

## Still absent: group calls

The server side is ready (`POST /v1/calls/:id/token` issues a LiveKit grant, and
`scope: 'GROUP'` calls carry an `sfuRoom`), and `docker-compose.yml` now provides
a LiveKit server. What is missing is the client: a group call has to connect the
room, publish local tracks, render every participant and map mute/camera/screen
state through LiveKit rather than the two-peer signaling path. The group call
buttons in `ChatsScreen` remain disabled until that exists, and
`call-flow-cross-browser.yml` does not cover SFU calls.
