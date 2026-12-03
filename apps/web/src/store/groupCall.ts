import {
  Room,
  RoomEvent,
  Track,
  type LocalAudioTrack,
  type LocalParticipant,
  type LocalVideoTrack,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type RemoteVideoTrack,
} from 'livekit-client';
import { create } from 'zustand';
import type { CallKind, CallTokenDTO } from '@voidlink/shared';

/**
 * Group calls go through the LiveKit SFU instead of a peer connection. This
 * store owns the room: it joins with the server-issued token, publishes the
 * microphone (and camera on a video call) and turns the room's participants
 * into the tiles the overlay renders.
 */
export interface GroupTile {
  identity: string;
  name: string;
  isLocal: boolean;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
  /** Screen share wins: it replaces the camera picture while it runs. */
  video: LocalVideoTrack | RemoteVideoTrack | null;
  audio: LocalAudioTrack | RemoteAudioTrack | null;
}

interface GroupCallState {
  callId: string | null;
  connected: boolean;
  tiles: GroupTile[];
  muted: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  error: string | null;
  answeredAtMs: number | null;
  /** Joins the room the server issued the token for. Throws when it cannot. */
  join: (credentials: CallTokenDTO, kind: CallKind, onClosed?: () => void) => Promise<void>;
  leave: () => void;
  toggleMute: () => void;
  toggleCamera: () => void;
  toggleScreenShare: () => void;
}

const initialState = {
  callId: null as string | null,
  connected: false,
  tiles: [] as GroupTile[],
  muted: false,
  cameraOn: false,
  screenSharing: false,
  error: null as string | null,
  answeredAtMs: null as number | null,
};

let room: Room | null = null;
/** Called when the room drops by itself, so the overlay does not linger. */
let closedHandler: (() => void) | null = null;

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function toTile(
  participant: LocalParticipant | RemoteParticipant,
  isLocal: boolean,
): GroupTile {
  const publication = (source: Track.Source) => participant.getTrackPublication(source);
  const screen = publication(Track.Source.ScreenShare)?.videoTrack ?? null;
  const camera = publication(Track.Source.Camera)?.videoTrack ?? null;
  return {
    identity: participant.identity,
    name: participant.name || participant.identity,
    isLocal,
    micEnabled: participant.isMicrophoneEnabled,
    cameraEnabled: participant.isCameraEnabled,
    screenSharing: participant.isScreenShareEnabled,
    video: screen ?? camera,
    audio: publication(Track.Source.Microphone)?.audioTrack ?? null,
  };
}

/** The room's participants, local first, in the shape the overlay renders. */
export function groupTiles(active: Room): GroupTile[] {
  return [
    toTile(active.localParticipant, true),
    ...[...active.remoteParticipants.values()].map((participant) =>
      toTile(participant, false),
    ),
  ];
}

/**
 * Room events that change what a tile shows. A published or subscribed track,
 * a mute and a participant join/leave all rebuild the snapshot; LiveKit owns
 * the media path itself, so there is nothing else to reconcile.
 */
const TILE_EVENTS = [
  RoomEvent.ParticipantConnected,
  RoomEvent.ParticipantDisconnected,
  RoomEvent.TrackSubscribed,
  RoomEvent.TrackUnsubscribed,
  RoomEvent.TrackUnpublished,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
] as const;

function refresh(): void {
  if (room) useGroupCallStore.setState({ tiles: groupTiles(room) });
}

/** Drops the room and its tracks without running the closed handler. */
function teardown(): void {
  const active = room;
  room = null;
  closedHandler = null;
  if (active) void active.disconnect();
  useGroupCallStore.setState({ ...initialState });
}

export const useGroupCallStore = create<GroupCallState>((set, get) => ({
  ...initialState,

  join: async (credentials, kind, onClosed) => {
    if (room) teardown();

    const next = new Room({ adaptiveStream: true, dynacast: true });
    room = next;
    closedHandler = onClosed ?? null;

    for (const event of TILE_EVENTS) next.on(event, refresh);
    next.on(RoomEvent.Disconnected, () => {
      const handler = closedHandler;
      teardown();
      handler?.();
    });

    set({ ...initialState, callId: credentials.callId });

    try {
      await next.connect(credentials.url, credentials.token);
      await next.localParticipant.setMicrophoneEnabled(true);
      if (kind === 'VIDEO') {
        await next.localParticipant.setTrackEnabled(Track.Source.Camera, true);
      }
      // A hang-up or an ended call may have torn the room down mid-join.
      if (room !== next) return;
      set({
        connected: true,
        muted: false,
        cameraOn: kind === 'VIDEO',
        answeredAtMs: Date.now(),
        tiles: groupTiles(next),
      });
    } catch (error) {
      if (room === next) teardown();
      throw error;
    }
  },

  leave: () => {
    teardown();
  },

  toggleMute: () => {
    const active = room;
    if (!active) return;
    const muted = !get().muted;
    void active.localParticipant
      .setMicrophoneEnabled(!muted)
      .then(() => {
        if (room === active) set({ muted, tiles: groupTiles(active) });
      })
      .catch((error) => {
        if (room === active)
          set({ error: message(error, 'Could not change the microphone') });
      });
  },

  toggleCamera: () => {
    const active = room;
    if (!active) return;
    const cameraOn = !get().cameraOn;
    void active.localParticipant
      .setTrackEnabled(Track.Source.Camera, cameraOn)
      .then(() => {
        if (room === active) set({ cameraOn, tiles: groupTiles(active) });
      })
      .catch((error) => {
        if (room === active) set({ error: message(error, 'Could not change the camera') });
      });
  },

  toggleScreenShare: () => {
    const active = room;
    if (!active) return;
    const screenSharing = !get().screenSharing;
    void active.localParticipant
      .setTrackEnabled(Track.Source.ScreenShare, screenSharing)
      .then(() => {
        if (room === active) set({ screenSharing, tiles: groupTiles(active) });
      })
      .catch((error) => {
        if (room === active) set({ error: message(error, 'Could not share the screen') });
      });
  },
}));
