import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallAck, CallDTO, CallTokenDTO } from '@voidlink/shared';

const apiPost = vi.hoisted(() => vi.fn());
const groupCall = vi.hoisted(() => ({ join: vi.fn(), leave: vi.fn() }));

// The LiveKit store is replaced so the test controls whether the room joins.
vi.mock('../lib/api', () => ({
  api: { get: vi.fn(), post: apiPost, patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('./groupCall', () => ({
  useGroupCallStore: { getState: () => groupCall },
}));

import { bindCallSocket, resetCallSession, useCallStore } from './call';
import type { SignalingSocket } from '../lib/socket';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const groupCallDto = {
  id: 'call-1',
  conversationId: 'group-1',
  kind: 'AUDIO',
  scope: 'GROUP',
  transport: 'SFU',
  status: 'RINGING',
  initiatorId: 'me',
  participants: [],
} as unknown as CallDTO;

const token: CallTokenDTO = {
  callId: 'call-1',
  room: 'call:call-1',
  url: 'wss://voidlink.example:7443',
  token: 'jwt',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
};

/** Starts a group call and answers the invite ack with `groupCallDto`. */
async function startGroupCall() {
  const emitted: { event: string; payload: unknown }[] = [];
  let ack: ((ack: CallAck) => void) | undefined;
  const socket = {
    connected: true,
    emit: vi.fn((event: string, payload: unknown, reply?: (ack: CallAck) => void) => {
      emitted.push({ event, payload });
      if (event === 'call:invite') ack = reply;
    }),
    on: vi.fn(),
  };
  bindCallSocket('me', socket as unknown as SignalingSocket);

  await useCallStore.getState().start('group-1', 'AUDIO', 'GROUP');
  expect(ack).toBeDefined();
  ack!({ ok: true, call: groupCallDto });
  await flush();
  await flush();
  return { emitted };
}

describe('group call availability', () => {
  beforeEach(() => {
    resetCallSession();
    groupCall.join.mockReset();
    groupCall.leave.mockReset();
    apiPost.mockReset();
  });

  it('shows a plain message when the LiveKit room cannot be reached', async () => {
    // A ws:// URL blocked as mixed content on the HTTPS app, a refused
    // certificate or LiveKit being down all end here.
    apiPost.mockResolvedValue(token);
    groupCall.join.mockRejectedValue(new Error('could not establish signal connection'));

    const { emitted } = await startGroupCall();

    expect(apiPost).toHaveBeenCalledWith('/v1/calls/call-1/token');
    expect(groupCall.join).toHaveBeenCalled();
    expect(useCallStore.getState().phase).toBe('idle');
    expect(useCallStore.getState().error).toBe('Group calls are not available right now.');
    expect(
      emitted.some(
        (entry) =>
          entry.event === 'call:end' &&
          (entry.payload as { callId?: string }).callId === 'call-1',
      ),
    ).toBe(true);
  });

  it('shows the same plain message when the server refuses a group token', async () => {
    apiPost.mockRejectedValue(new Error('Group calls are not configured on this server'));

    const { emitted } = await startGroupCall();

    expect(groupCall.join).not.toHaveBeenCalled();
    expect(useCallStore.getState().error).toBe('Group calls are not available right now.');
    expect(useCallStore.getState().phase).toBe('idle');
    expect(emitted.some((entry) => entry.event === 'call:end')).toBe(true);
  });
});
