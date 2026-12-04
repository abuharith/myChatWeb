# Calls: local stack, browser suite and CI

The call path is the one part of VoidLink that cannot be verified from a unit
test: it needs a real browser, a real peer connection and, outside loopback, a
TURN relay. This page covers the pieces that make that testable.

## What runs where

| Piece                                                                                           | Where                                                            |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `npm run test:e2e` (accept, decline, ring-out, badge, live media, signaling drop, screen share) | Chromium in `ci.yml` on every PR and push to `main` / `feat/**`  |
| `npm run test:e2e` on the group spec (real LiveKit room, three accounts)                        | `group-call` job in `ci.yml`, with a downloaded `livekit-server` |
| Postgres + coturn + LiveKit                                                                     | `docker-compose.yml`                                             |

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

## Group calls

A direct call stays peer to peer; a call in a group conversation is created with
`scope: 'GROUP'` and an `sfuRoom`, and every participant joins it through
`POST /v1/calls/:id/token` (a LiveKit grant scoped to that room, valid for an
hour). The client keeps the same ring/accept flow, but once the call is accepted
it connects `livekit-client` to the room instead of creating an
`RTCPeerConnection`: `apps/web/src/store/groupCall.ts` publishes the microphone
(and camera on a video call) and turns the room's participants and tracks into
tiles, which `GroupCallOverlay` renders as a grid.

A refused microphone or a missing camera does not cost the seat. Tracks are
published after the room connection, so either can fail on its own: the tab
joins muted (and camera-off), keeps its tile and can retry the device from the
overlay's controls.

Hanging up sends `call:leave`, not `call:end`: the server marks only that
participant `LEFT` and closes the call when nobody live remains. Mute, camera and
screen share are published as room track state, so LiveKit fans them out rather
than the app's own signaling.

A running group call can be joined after the ring is over. While a group call is
`ACTIVE`, the signaling namespace pushes `call:presence` (the call, or `null`
when it ends) to every member's tabs, and answers `call:presence:sync` with a
`call:presence:snapshot` for a tab that has just connected. Both carry a
per-conversation `seq` from one database clock (`call_presence_seq`, claimed
after the call write commits), and the client applies an answer only if it is
newer than the last one it saw for that conversation. That is what keeps a slow
snapshot — which may be answered by another API instance through the Redis
adapter — from dropping a call that started while it was in flight. The conversation list
shows a Join chip from that state and the conversation header offers a Join
button, so a reloaded tab, a tab closed while the call started, or a second
device sees the call without opening the conversation. `call:accept` re-seats a
member whatever an earlier decline or leave did. Within one browser profile, a
Web Lock (`apps/web/src/lib/callLeader.ts`) lets a single tab own the room: two
tabs would otherwise join with the same LiveKit identity and the SFU would
disconnect the first session.

The lock covers one browser profile, but a seat belongs to the account: joining
the same room from another device is allowed, and the SFU hands the identity to
the newcomer, disconnecting the older session with `DUPLICATE_IDENTITY`. The tab
that lost the room treats that reason as a takeover rather than a hang-up: it
closes the overlay and says so in the conversation header, leaving the call
itself running for everyone else.

`livekit-client` is a dependency of the web app, but no LiveKit runtime is
required for the ordinary suite. `docker-compose.yml` runs one locally, and the
`group-call` CI job downloads the `livekit-server` release binary and starts it
before running `apps/web/e2e/group-call.spec.ts`: three accounts join one room,
assert each page decodes the other two cameras, and check that one participant
leaving does not end the call for the others. Locally, the spec is skipped unless
`E2E_LIVEKIT=1` and the `LIVEKIT_*` variables point at a running server.
