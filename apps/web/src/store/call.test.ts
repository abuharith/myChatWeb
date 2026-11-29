import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallAck, CallCredentialsDTO, CallDTO } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());

// The store only needs `api.get` for these paths; the socket is faked below.
vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import { bindCallSocket, resetCallSession, useCallStore } from './call';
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
  const socket = {
    connected: true,
    emit: vi.fn((event: string, payload: unknown, ack?: (ack: CallAck) => void) => {
      emitted.push({ event, payload });
      if (ack) acks.set(event, ack);
    }),
    on: vi.fn(),
  };
  bindCallSocket('me', socket as unknown as SignalingSocket);
  return { emitted, acks, socket };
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
