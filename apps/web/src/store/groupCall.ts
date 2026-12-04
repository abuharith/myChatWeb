import type {
  DisconnectReason,
  LocalAudioTrack,
  LocalParticipant,
  LocalVideoTrack,
  RemoteAudioTrack,
  RemoteParticipant,
  RemoteVideoTrack,
  Room,
  Track as LiveKitTrack,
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
  /**
   * Joins the room the server issued the token for. Throws when it cannot.
   * `onClosed` reports a room that dropped by itself, and whether another
   * device took this account's seat in it.
   */
  join: (
    credentials: CallTokenDTO,
    kind: CallKind,
    onClosed?: (takenOver: boolean) => void,
  ) => Promise<void>;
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

type LiveKitModule = typeof import('livekit-client');

let room: Room | null = null;
/** Called when the room drops by itself, so the overlay does not linger. */
let closedHandler: ((takenOver: boolean) => void) | null = null;
/**
 * The SFU SDK is a sizeable dependency that a direct call never needs, so it is
 * fetched on the first group join and kept for later calls in this tab.
 */
let liveKit: LiveKitModule | null = null;

async function loadLiveKit(): Promise<LiveKitModule> {
  liveKit ??= await import('livekit-client');
  return liveKit;
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Publishes one track, reporting whether it worked. A refused microphone or a
 * missing camera costs that track, not the seat: the room is already joined.
 */
async function tryPublish(publish: () => Promise<unknown>): Promise<boolean> {
  try {
    await publish();
    return true;
  } catch {
    return false;
  }
}

function toTile(
  participant: LocalParticipant | RemoteParticipant,
  isLocal: boolean,
  Track: LiveKitModule['Track'],
): GroupTile {
  const publication = (source: LiveKitTrack.Source) =>
    participant.getTrackPublication(source);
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
export function groupTiles(active: Room, Track: LiveKitModule['Track']): GroupTile[] {
  return [
    toTile(active.localParticipant, true, Track),
    ...[...active.remoteParticipants.values()].map((participant) =>
      toTile(participant, false, Track),
    ),
  ];
}

function refresh(): void {
  if (room && liveKit) {
    useGroupCallStore.setState({ tiles: groupTiles(room, liveKit.Track) });
  }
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
    const sdk = await loadLiveKit();
    const { Room, RoomEvent, Track } = sdk;
    if (room) teardown();

    const next = new Room({ adaptiveStream: true, dynacast: true });
    room = next;
    closedHandler = onClosed ?? null;

    // Events that change what a tile shows: a published or subscribed track, a
    // mute and a participant join/leave all rebuild the snapshot.
    const tileEvents = [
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
    for (const event of tileEvents) next.on(event, refresh);
    next.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      const handler = closedHandler;
      // A seat is held per account: another device joining the same room takes
      // the identity over and the SFU drops this session with this reason.
      const takenOver = reason === sdk.DisconnectReason.DUPLICATE_IDENTITY;
      teardown();
      handler?.(takenOver);
    });

    set({ ...initialState, callId: credentials.callId });

    try {
      await next.connect(credentials.url, credentials.token);
      // Joining muted and camera-off is better than not joining at all: the
      // controls stay available, so a device can be retried once permitted.
      const muted = !(await tryPublish(() =>
        next.localParticipant.setMicrophoneEnabled(true),
      ));
      const cameraOn =
        kind === 'VIDEO' &&
        (await tryPublish(() =>
          next.localParticipant.setTrackEnabled(Track.Source.Camera, true),
        ));
      // A hang-up or an ended call may have torn the room down mid-join.
      if (room !== next) return;
      set({
        connected: true,
        muted,
        cameraOn,
        answeredAtMs: Date.now(),
        tiles: groupTiles(next, Track),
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
    const sdk = liveKit;
    if (!active || !sdk) return;
    const muted = !get().muted;
    void active.localParticipant
      .setMicrophoneEnabled(!muted)
      .then(() => {
        if (room === active) set({ muted, tiles: groupTiles(active, sdk.Track) });
      })
      .catch((error) => {
        if (room === active)
          set({ error: message(error, 'Could not change the microphone') });
      });
  },

  toggleCamera: () => {
    const active = room;
    const sdk = liveKit;
    if (!active || !sdk) return;
    const cameraOn = !get().cameraOn;
    void active.localParticipant
      .setTrackEnabled(sdk.Track.Source.Camera, cameraOn)
      .then(() => {
        if (room === active) set({ cameraOn, tiles: groupTiles(active, sdk.Track) });
      })
      .catch((error) => {
        if (room === active) set({ error: message(error, 'Could not change the camera') });
      });
  },

  toggleScreenShare: () => {
    const active = room;
    const sdk = liveKit;
    if (!active || !sdk) return;
    const screenSharing = !get().screenSharing;
    void active.localParticipant
      .setTrackEnabled(sdk.Track.Source.ScreenShare, screenSharing)
      .then(() => {
        if (room === active) set({ screenSharing, tiles: groupTiles(active, sdk.Track) });
      })
      .catch((error) => {
        if (room === active) set({ error: message(error, 'Could not share the screen') });
      });
  },
}));
