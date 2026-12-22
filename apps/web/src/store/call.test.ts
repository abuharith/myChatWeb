import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallAck, CallCredentialsDTO, CallDTO } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());

// The store only needs `api.get` for these paths; the socket is faked below.
vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import { bindCallSocket, qualityLevel, resetCallSession, useCallStore } from './call';
import type { SignalingSocket } from '../lib/socket';

type Emitted = { event: string; payload: unknown };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function fakeStream() {
  const stop = vi.fn();
  const stream = {
    getTracks: () => [{ stop }, { stop }],
    getAudioTracks: () => [],
    getVideoTracks: () => [],
  } as unknown as MediaStream;
  return { stream, stop };
}

/**
 * Minimal `SignalingSocket`: records emits and hands back the invite ack so a
 * test can answer it after a local cancel, exactly like a slow server would.
 */
function setup() {
  const emitted: Emitted[] = [];
  const acks = new Map<string, (ack: CallAck) => void>();
  const handlers = new Map<string, (...args: any[]) => void>();
  const socket = {
    connected: true,
    emit: vi.fn((event: string, payload: unknown, ack?: (ack: CallAck) => void) => {
      emitted.push({ event, payload });
      if (ack) acks.set(event, ack);
    }),
    on: vi.fn((event: string, handler: (payload: any) => void) => {
      handlers.set(event, handler);
    }),
  };
  bindCallSocket('me', socket as unknown as SignalingSocket);
  return { emitted, acks, socket, handlers };
}

function callEnds(emitted: Emitted[], callId: string) {
  return emitted.filter(
    (entry) =>
      entry.event === 'call:end' &&
      (entry.payload as { callId?: string }).callId === callId,
  );
}

const fakeCall = {
  id: 'call-1',
  conversationId: 'conv-1',
  kind: 'VIDEO',
  status: 'RINGING',
  initiatorId: 'me',
  participants: [],
} as unknown as CallDTO;

function participant(state: 'RINGING' | 'JOINED' | 'LEFT') {
  return {
    userId: 'callee',
    displayName: 'Callee',
    avatarUrl: null,
    state,
    isMuted: false,
    cameraOn: true,
    screenSharing: false,
    handRaisedAt: null,
    connectionQuality: 'UNKNOWN',
    joinedAt: null,
    leftAt: null,
    durationSeconds: null,
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('call store cancellation during the permission prompt', () => {
  let getUserMedia: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetCallSession();
    getUserMedia = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    apiGet.mockReset();
  });

  it('hanging up while getUserMedia is pending never invites the callee', async () => {
    const media = deferred<MediaStream>();
    const { stream, stop } = fakeStream();
    getUserMedia.mockReturnValue(media.promise);
    const { emitted } = setup();

    const starting = useCallStore.getState().start('conv-1', 'VIDEO');
    expect(useCallStore.getState().phase).toBe('outgoing');

    useCallStore.getState().hangup();
    media.resolve(stream);
    await starting;

    expect(emitted.map((entry) => entry.event)).not.toContain('call:invite');
    expect(stop).toHaveBeenCalledTimes(2);
    expect(useCallStore.getState().phase).toBe('idle');
    expect(useCallStore.getState().localStream).toBeNull();
  });

  it('ends an invite that the server acknowledges after a local hangup', async () => {
    const media = deferred<MediaStream>();
    const { stream, stop } = fakeStream();
    getUserMedia.mockReturnValue(media.promise);
    const { emitted, acks } = setup();

    const starting = useCallStore.getState().start('conv-1', 'VIDEO');
    media.resolve(stream);
    await starting;
    expect(emitted.map((entry) => entry.event)).toContain('call:invite');

    // The caller hangs up before the server's ack arrives, so the invite lands
    // afterwards and would otherwise leave a hidden call ringing.
    useCallStore.getState().hangup();
    const ack = acks.get('call:invite');
    expect(ack).toBeDefined();
    ack!({ ok: true, call: fakeCall });
    await flush();

    expect(callEnds(emitted, 'call-1')).toHaveLength(1);
    expect(stop).toHaveBeenCalled();
    expect(useCallStore.getState().phase).toBe('idle');
    expect(useCallStore.getState().call).toBeNull();
  });

  it('ends the call when hanging up while the credentials request is in flight', async () => {
    const media = deferred<MediaStream>();
    const { stream, stop } = fakeStream();
    getUserMedia.mockReturnValue(media.promise);
    const credentials = deferred<CallCredentialsDTO>();
    apiGet.mockReturnValue(credentials.promise);
    const { emitted, acks } = setup();

    const starting = useCallStore.getState().start('conv-1', 'AUDIO');
    media.resolve(stream);
    await starting;

    acks.get('call:invite')!({ ok: true, call: fakeCall });
    await flush();
    expect(apiGet).toHaveBeenCalledWith('/v1/calls/call-1');

    useCallStore.getState().hangup();
    credentials.resolve({ call: fakeCall, turn: null });
    await flush();

    expect(callEnds(emitted, 'call-1')).toHaveLength(1);
    expect(stop).toHaveBeenCalled();
    expect(useCallStore.getState().phase).toBe('idle');
  });

  it('starts the elapsed timer when the callee joins and clears it when the call ends', () => {
    const { handlers } = setup();
    useCallStore.setState({
      phase: 'outgoing',
      call: { ...fakeCall, participants: [participant('RINGING')] } as CallDTO,
      answeredAtMs: null,
    });

    handlers.get('call:participant')!({
      callId: 'call-1',
      participant: { ...participant('JOINED'), joinedAt: new Date().toISOString() },
    });

    const answeredAtMs = useCallStore.getState().answeredAtMs;
    expect(answeredAtMs).toEqual(expect.any(Number));
    expect(useCallStore.getState().phase).toBe('connecting');
    expect(useCallStore.getState().call?.status).toBe('ACTIVE');

    handlers.get('call:ended')!({ callId: 'call-1', reason: 'HANGUP', durationSeconds: 5 });
    expect(useCallStore.getState().answeredAtMs).toBeNull();
    useCallStore.getState().dismiss();
  });

  it('tracks the peer connection quality and ignores own or other-call reports', () => {
    const { handlers } = setup();
    useCallStore.setState({
      phase: 'active',
      call: {
        ...fakeCall,
        status: 'ACTIVE',
        participants: [participant('JOINED')],
      } as CallDTO,
    });

    const qualityReport = (callId: string, userId: string, level: string) =>
      handlers.get('call:quality')!({ callId, userId, rtt: 40, loss: 0, level });

    qualityReport('call-1', 'callee', 'FAIR');
    expect(useCallStore.getState().quality).toBe('FAIR');

    // Our own stats cannot describe the remote side, and a stale call must not
    // repaint the current overlay's indicator.
    qualityReport('call-1', 'me', 'EXCELLENT');
    expect(useCallStore.getState().quality).toBe('FAIR');
    qualityReport('call-2', 'callee', 'EXCELLENT');
    expect(useCallStore.getState().quality).toBe('FAIR');

    handlers.get('call:ended')!({
      callId: 'call-1',
      reason: 'HANGUP',
      durationSeconds: 30,
    });
    expect(useCallStore.getState().quality).toBe('UNKNOWN');
    useCallStore.getState().dismiss();
  });

  it("drops this tab's invitation when another tab answers the call", () => {
    const { handlers } = setup();
    handlers.get('call:incoming')!({
      callId: 'call-1',
      from: {
        id: 'caller',
        username: 'rune',
        displayName: 'Rune Kael',
        avatarUrl: null,
        presence: 'ONLINE',
        lastSeenAt: null,
      },
      kind: 'AUDIO',
      scope: 'DIRECT',
      conversationId: 'conv-1',
      expiresAt: new Date(Date.now() + 45_000).toISOString(),
    });
    expect(useCallStore.getState().phase).toBe('incoming');

    // The account's own JOINED state reaches every tab; the tab that answered
    // holds a call by then, so only the still-ringing tab is dismissed.
    handlers.get('call:participant')!({
      callId: 'call-1',
      participant: { ...participant('JOINED'), userId: 'me' },
    });

    expect(useCallStore.getState().phase).toBe('idle');
    expect(useCallStore.getState().incoming).toBeNull();
  });

  it('dismisses a ringing invitation when the call rings out unanswered', () => {
    const { handlers } = setup();
    handlers.get('call:incoming')!({
      callId: 'call-1',
      from: {
        id: 'caller',
        username: 'rune',
        displayName: 'Rune Kael',
        avatarUrl: null,
        presence: 'ONLINE',
        lastSeenAt: null,
      },
      kind: 'AUDIO',
      scope: 'DIRECT',
      conversationId: 'conv-1',
      expiresAt: new Date(Date.now() + 45_000).toISOString(),
    });
    expect(useCallStore.getState().phase).toBe('incoming');

    // Only the invitation that rang out comes down; other calls are ignored.
    handlers.get('call:ended')!({
      callId: 'call-2',
      reason: 'MISSED',
      durationSeconds: null,
    });
    expect(useCallStore.getState().phase).toBe('incoming');

    handlers.get('call:ended')!({
      callId: 'call-1',
      reason: 'MISSED',
      durationSeconds: null,
    });
    expect(useCallStore.getState().phase).toBe('idle');
    expect(useCallStore.getState().incoming).toBeNull();
  });

  it('maps measured latency and loss onto the shared quality scale', () => {
    expect(qualityLevel(40, 0)).toBe('EXCELLENT');
    expect(qualityLevel(200, 0.02)).toBe('GOOD');
    expect(qualityLevel(400, 0.05)).toBe('FAIR');
    expect(qualityLevel(900, 0.2)).toBe('POOR');
    // No sampled round trip yet: do not claim the connection is excellent.
    expect(qualityLevel(0, 0)).toBe('UNKNOWN');
  });

  it('logging out while getUserMedia is pending drops the invite too', async () => {
    const media = deferred<MediaStream>();
    const { stream, stop } = fakeStream();
    getUserMedia.mockReturnValue(media.promise);
    const { emitted } = setup();

    const starting = useCallStore.getState().start('conv-1', 'VIDEO');
    resetCallSession();
    media.resolve(stream);
    await starting;

    expect(emitted.map((entry) => entry.event)).not.toContain('call:invite');
    expect(stop).toHaveBeenCalledTimes(2);
    expect(useCallStore.getState().phase).toBe('idle');
  });
});

describe('call ended note', () => {
  beforeEach(() => {
    resetCallSession();
  });

  it('returns to idle at once and answers the next call instead of busy', () => {
    const { emitted, handlers } = setup();
    useCallStore.setState({
      phase: 'active',
      call: { ...fakeCall, status: 'ACTIVE' } as CallDTO,
      answeredAtMs: Date.now(),
    });

    handlers.get('call:ended')!({ callId: 'call-1', reason: 'HANGUP', durationSeconds: 9 });
    expect(useCallStore.getState().phase).toBe('idle');
    expect(useCallStore.getState().call).toBeNull();
    expect(useCallStore.getState().endedReason).toBe('HANGUP');
    expect(useCallStore.getState().endedCall).toMatchObject({
      conversationId: 'conv-1',
      kind: 'VIDEO',
    });

    handlers.get('call:incoming')!({
      callId: 'call-2',
      from: {
        id: 'caller',
        username: 'rune',
        displayName: 'Rune Kael',
        avatarUrl: null,
        presence: 'ONLINE',
        lastSeenAt: null,
      },
      kind: 'AUDIO',
      scope: 'DIRECT',
      conversationId: 'conv-1',
      expiresAt: new Date(Date.now() + 45_000).toISOString(),
    });

    expect(useCallStore.getState().phase).toBe('incoming');
    expect(useCallStore.getState().incoming?.callId).toBe('call-2');
    expect(useCallStore.getState().endedReason).toBeNull();
    expect(emitted.map((entry) => entry.event)).not.toContain('call:busy');
  });

  it('keeps the ended note and Call again for ten seconds, then clears them', () => {
    vi.useFakeTimers();
    try {
      const { handlers } = setup();
      useCallStore.setState({
        phase: 'active',
        call: { ...fakeCall, status: 'ACTIVE' } as CallDTO,
      });
      handlers.get('call:ended')!({ callId: 'call-1', reason: 'DECLINED', durationSeconds: null });
      expect(useCallStore.getState().endedReason).toBe('DECLINED');
      expect(useCallStore.getState().endedCall).not.toBeNull();
      vi.advanceTimersByTime(9000);
      expect(useCallStore.getState().endedReason).toBe('DECLINED');
      vi.advanceTimersByTime(1000);
      expect(useCallStore.getState().endedReason).toBeNull();
      expect(useCallStore.getState().endedCall).toBeNull();
      expect(useCallStore.getState().phase).toBe('idle');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('group call presence', () => {
  beforeEach(() => {
    resetCallSession();
  });

  it('orders presence events and snapshots by conversation sequence', () => {
    const { emitted, handlers } = setup();
    // A freshly connected socket asks what is already running rather than guessing.
    handlers.get('connect')!();
    expect(emitted.map((entry) => entry.event)).toContain('call:presence:sync');

    const live = {
      ...fakeCall,
      status: 'ACTIVE',
      scope: 'GROUP',
      transport: 'SFU',
    } as CallDTO;

    handlers.get('call:presence')!({ conversationId: 'conv-1', call: live, seq: 5 });
    expect(useCallStore.getState().groupCalls['conv-1']?.id).toBe('call-1');

    // An event older than the one already applied changes nothing.
    handlers.get('call:presence')!({ conversationId: 'conv-1', call: null, seq: 4 });
    expect(useCallStore.getState().groupCalls['conv-1']?.id).toBe('call-1');

    // A snapshot read before that start answered "no call here": it must not
    // drop the call the newer event announced.
    handlers.get('call:presence:snapshot')!({ calls: [], seqs: { 'conv-1': 4 } });
    expect(useCallStore.getState().groupCalls['conv-1']?.id).toBe('call-1');

    // A snapshot read after the end replaces the whole map, so the call goes.
    handlers.get('call:presence:snapshot')!({ calls: [], seqs: { 'conv-1': 6 } });
    expect(useCallStore.getState().groupCalls).toEqual({});

    // Calls the client was not told about are still taken from the snapshot.
    const other = { ...live, id: 'call-2', conversationId: 'conv-2' } as CallDTO;
    handlers.get('call:presence:snapshot')!({
      calls: [other],
      seqs: { 'conv-1': 7, 'conv-2': 7 },
    });
    expect(Object.keys(useCallStore.getState().groupCalls)).toEqual(['conv-2']);

    // Ending some other call must not hide a call still running elsewhere.
    useCallStore.setState({ phase: 'active', call: other });
    useCallStore.getState().dismiss();
    expect(useCallStore.getState().groupCalls['conv-2']?.id).toBe('call-2');

    // Signing out, however, drops the previous account's calls and sequences.
    resetCallSession();
    expect(useCallStore.getState().groupCalls).toEqual({});
    handlers.get('call:presence:snapshot')!({ calls: [live], seqs: { 'conv-1': 1 } });
    expect(useCallStore.getState().groupCalls['conv-1']?.id).toBe('call-1');
  });
});

describe('screen sharing', () => {
  const cameraTrack = {
    kind: 'video',
    readyState: 'live',
    stop: vi.fn(),
  } as unknown as MediaStreamTrack;
  const displayTrack = {
    kind: 'video',
    readyState: 'live',
    stop: vi.fn(),
    addEventListener: vi.fn(),
  } as unknown as MediaStreamTrack;

  class FakePeerConnection {
    static last: FakePeerConnection | null = null;
    senders = [
      {
        track: cameraTrack as MediaStreamTrack | null,
        replaceTrack: vi.fn(async (track: MediaStreamTrack | null) => {
          this.senders[0]!.track = track;
        }),
      },
    ];
    signalingState = 'stable';
    connectionState = 'connected';
    iceConnectionState = 'connected';
    onicecandidate: unknown = null;
    ontrack: unknown = null;
    onconnectionstatechange: unknown = null;
    getSenders = () => this.senders;
    addTrack = vi.fn();
    addIceCandidate = vi.fn(async () => undefined);
    getStats = vi.fn(async () => new Map());
    createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'v=0' }));
    setLocalDescription = vi.fn(async () => undefined);
    close = vi.fn();
    constructor() {
      FakePeerConnection.last = this;
    }
  }

  beforeEach(() => {
    resetCallSession();
    FakePeerConnection.last = null;
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
    const media = deferred<MediaStream>();
    const { stream } = fakeStream();
    const getUserMedia = vi.fn(() => media.promise);
    const getDisplayMedia = vi.fn(async () => ({
      getTracks: () => [displayTrack],
      getVideoTracks: () => [displayTrack],
    }));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, getDisplayMedia } });
    apiGet.mockReset();
    apiGet.mockResolvedValue({ call: { ...fakeCall, status: 'ACTIVE' }, turn: null });
    media.resolve(stream);
  });

  it('replaces the video sender with the display capture and restores the camera', async () => {
    const { emitted, acks } = setup();
    await useCallStore.getState().start('conv-1', 'VIDEO');
    acks.get('call:invite')!({ ok: true, call: fakeCall });
    await flush();
    useCallStore.setState({ phase: 'active' });

    const peer = FakePeerConnection.last!;
    expect(peer.senders[0]!.track).toBe(cameraTrack);

    await useCallStore.getState().startScreenShare();

    expect(useCallStore.getState().screenSharing).toBe(true);
    expect(peer.senders[0]!.track).toBe(displayTrack);
    expect(emitted).toContainEqual({
      event: 'call:media',
      payload: { callId: 'call-1', screenSharing: true },
    });

    useCallStore.getState().stopScreenShare();

    // Back to the camera track, and the browser's capture is released.
    expect(useCallStore.getState().screenSharing).toBe(false);
    expect(peer.senders[0]!.track).toBe(cameraTrack);
    expect(displayTrack.stop).toHaveBeenCalled();
    expect(emitted).toContainEqual({
      event: 'call:media',
      payload: { callId: 'call-1', screenSharing: false },
    });
  });
});
