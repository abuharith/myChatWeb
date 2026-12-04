import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallTokenDTO } from '@voidlink/shared';

/**
 * The store is exercised against a fake room: joining, publishing, the tile
 * snapshot and the toggles are ours, while the media path belongs to the SDK.
 * The real thing is covered by the group-call browser test in CI, which starts
 * an actual LiveKit server.
 */
const { FakeRoom, rooms, connection } = vi.hoisted(() => {
  const rooms: any[] = [];
  const connection: {
    failure: Error | null;
    micFailure: Error | null;
    cameraFailure: Error | null;
  } = { failure: null, micFailure: null, cameraFailure: null };

  class FakeParticipant {
    publications = new Map<string, { videoTrack?: unknown; audioTrack?: unknown }>();
    isMicrophoneEnabled = false;
    isCameraEnabled = false;
    isScreenShareEnabled = false;
    camera = { kind: 'video' };
    microphone = { kind: 'audio' };

    constructor(
      public identity: string,
      public name: string,
    ) {}

    getTrackPublication(source: string) {
      return this.publications.get(source);
    }

    setMicrophoneEnabled = vi.fn(async (enabled: boolean) => {
      if (enabled && connection.micFailure) throw connection.micFailure;
      this.isMicrophoneEnabled = enabled;
      if (enabled) this.publications.set('microphone', { audioTrack: this.microphone });
      return undefined;
    });

    setTrackEnabled = vi.fn(async (source: string, enabled: boolean) => {
      if (enabled && source === 'camera' && connection.cameraFailure)
        throw connection.cameraFailure;
      if (source === 'camera') {
        this.isCameraEnabled = enabled;
        this.publications.set('camera', enabled ? { videoTrack: this.camera } : {});
      }
      if (source === 'screen_share') {
        this.isScreenShareEnabled = enabled;
      }
      return undefined;
    });
  }

  class FakeRoom {
    handlers = new Map<string, Set<(...args: unknown[]) => void>>();
    localParticipant = new FakeParticipant('me', 'Me');
    remoteParticipants = new Map<string, InstanceType<typeof FakeParticipant>>();
    connected = false;
    connect = vi.fn(async () => {
      if (connection.failure) throw connection.failure;
      this.connected = true;
    });
    disconnect = vi.fn(async () => {
      if (!this.connected) return;
      this.connected = false;
      this.emit('disconnected');
    });

    constructor() {
      rooms.push(this);
    }

    on(event: string, handler: (...args: unknown[]) => void) {
      const set = this.handlers.get(event) ?? new Set();
      set.add(handler);
      this.handlers.set(event, set);
      return this;
    }

    emit(event: string, ...args: unknown[]) {
      for (const handler of this.handlers.get(event) ?? []) handler(...args);
    }

    addRemote(identity: string, name: string) {
      const participant = new FakeParticipant(identity, name);
      this.remoteParticipants.set(identity, participant);
      this.emit('participantConnected', participant);
      return participant;
    }
  }

  return { FakeRoom, rooms, connection };
});

vi.mock('livekit-client', () => ({
  Room: FakeRoom,
  RoomEvent: {
    ParticipantConnected: 'participantConnected',
    ParticipantDisconnected: 'participantDisconnected',
    TrackSubscribed: 'trackSubscribed',
    TrackUnsubscribed: 'trackUnsubscribed',
    TrackUnpublished: 'trackUnpublished',
    TrackMuted: 'trackMuted',
    TrackUnmuted: 'trackUnmuted',
    LocalTrackPublished: 'localTrackPublished',
    LocalTrackUnpublished: 'localTrackUnpublished',
    Disconnected: 'disconnected',
  },
  Track: {
    Source: { Camera: 'camera', Microphone: 'microphone', ScreenShare: 'screen_share' },
  },
  DisconnectReason: { CLIENT_INITIATED: 1, DUPLICATE_IDENTITY: 2 },
}));

import { useGroupCallStore } from './groupCall';

const token: CallTokenDTO = {
  callId: 'call-1',
  room: 'call:call-1',
  url: 'ws://livekit.test',
  token: 'jwt',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('group call store', () => {
  beforeEach(() => {
    useGroupCallStore.getState().leave();
    rooms.length = 0;
    connection.failure = null;
    connection.micFailure = null;
    connection.cameraFailure = null;
  });

  it('joins with the server token and publishes the microphone and camera', async () => {
    await useGroupCallStore.getState().join(token, 'VIDEO');

    const room = rooms[0]!;
    expect(room.connect).toHaveBeenCalledWith('ws://livekit.test', 'jwt');
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(true);
    expect(room.localParticipant.setTrackEnabled).toHaveBeenCalledWith('camera', true);

    const state = useGroupCallStore.getState();
    expect(state.connected).toBe(true);
    expect(state.cameraOn).toBe(true);
    expect(state.muted).toBe(false);
    expect(state.tiles).toHaveLength(1);
    expect(state.tiles[0]!.isLocal).toBe(true);
  });

  it('joins muted and camera-off when the devices are refused', async () => {
    // A denied microphone and a machine without a camera must cost the tracks,
    // not the seat: the room is joined so the call still carries audio/video in.
    connection.micFailure = new DOMException('denied', 'NotAllowedError');
    connection.cameraFailure = new DOMException('missing', 'NotFoundError');

    await useGroupCallStore.getState().join(token, 'VIDEO');

    const state = useGroupCallStore.getState();
    expect(state.connected).toBe(true);
    expect(state.muted).toBe(true);
    expect(state.cameraOn).toBe(false);
    expect(rooms[0]!.localParticipant.isMicrophoneEnabled).toBe(false);
    expect(state.error).toBeNull();
  });

  it('does not open the camera on an audio call', async () => {
    await useGroupCallStore.getState().join(token, 'AUDIO');

    expect(rooms[0]!.localParticipant.setTrackEnabled).not.toHaveBeenCalled();
    expect(useGroupCallStore.getState().cameraOn).toBe(false);
  });

  it('adds a tile when a remote participant joins and drops it when they leave', async () => {
    await useGroupCallStore.getState().join(token, 'VIDEO');
    const room = rooms[0]!;

    room.addRemote('them', 'Them');
    expect(useGroupCallStore.getState().tiles.map((tile) => tile.identity)).toEqual([
      'me',
      'them',
    ]);

    room.remoteParticipants.clear();
    room.emit('participantDisconnected');
    expect(useGroupCallStore.getState().tiles).toHaveLength(1);
  });

  it('mutes, toggles the camera and shares the screen through the room', async () => {
    await useGroupCallStore.getState().join(token, 'VIDEO');
    const room = rooms[0]!;

    useGroupCallStore.getState().toggleMute();
    await flush();
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
    expect(useGroupCallStore.getState().muted).toBe(true);

    useGroupCallStore.getState().toggleCamera();
    await flush();
    expect(room.localParticipant.setTrackEnabled).toHaveBeenLastCalledWith('camera', false);
    expect(useGroupCallStore.getState().cameraOn).toBe(false);

    useGroupCallStore.getState().toggleScreenShare();
    await flush();
    expect(room.localParticipant.setTrackEnabled).toHaveBeenLastCalledWith(
      'screen_share',
      true,
    );
    expect(useGroupCallStore.getState().screenSharing).toBe(true);
  });

  it('leaves the room and resets without reporting a closure', async () => {
    const onClosed = vi.fn();
    await useGroupCallStore.getState().join(token, 'AUDIO', onClosed);
    const room = rooms[0]!;

    useGroupCallStore.getState().leave();
    await flush();

    expect(room.disconnect).toHaveBeenCalled();
    expect(onClosed).not.toHaveBeenCalled();
    expect(useGroupCallStore.getState().callId).toBeNull();
    expect(useGroupCallStore.getState().tiles).toHaveLength(0);
  });

  it('reports a room that drops by itself so the overlay can close', async () => {
    const onClosed = vi.fn();
    await useGroupCallStore.getState().join(token, 'AUDIO', onClosed);

    rooms[0]!.emit('disconnected');
    await flush();

    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledWith(false);
    expect(useGroupCallStore.getState().connected).toBe(false);
    expect(useGroupCallStore.getState().callId).toBeNull();
  });

  it('names the seat being taken over by another device', async () => {
    const onClosed = vi.fn();
    await useGroupCallStore.getState().join(token, 'AUDIO', onClosed);

    // The SFU serves one session per identity and closes the older one with
    // this reason when the same account joins from a second device.
    rooms[0]!.emit('disconnected', 2);
    await flush();

    expect(onClosed).toHaveBeenCalledWith(true);
    expect(useGroupCallStore.getState().callId).toBeNull();
  });

  it('surfaces a failed join and leaves nothing behind', async () => {
    connection.failure = new Error('room is full');

    await expect(useGroupCallStore.getState().join(token, 'AUDIO')).rejects.toThrow(
      'room is full',
    );
    expect(useGroupCallStore.getState().callId).toBeNull();
  });
});
