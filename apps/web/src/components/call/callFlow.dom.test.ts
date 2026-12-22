// @vitest-environment jsdom
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import React, { act } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  CallAck,
  CallCredentialsDTO,
  CallDTO,
  CallIncomingEvent,
  CallNotificationDTO,
} from '@voidlink/shared';
import type { SignalingSocket } from '../../lib/socket';

const apiGet = vi.hoisted(() => vi.fn());

vi.mock('../../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../lib/ringtone', () => ({ startRingtone: vi.fn(), stopRingtone: vi.fn() }));

import { CallOverlay } from './CallOverlay';
import { useCallStore, bindCallSocket, resetCallSession } from '../../store/call';
import { useNotificationStore } from '../../store/notifications';

// React only treats act() as supported when the test environment says so.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

type Emitted = { event: string; payload: unknown };

function setupSocket() {
  const emitted: Emitted[] = [];
  const handlers = new Map<string, (payload: any) => void>();
  const socket = {
    connected: true,
    on: (event: string, handler: (payload: any) => void) => handlers.set(event, handler),
    emit: (event: string, payload: unknown, ack?: (result: CallAck) => void) => {
      emitted.push({ event, payload });
      if (event === 'call:accept') ack?.({ ok: true, call: activeCall });
      if (event === 'call:decline') ack?.({ ok: true, call: ringingCall });
    },
  };
  bindCallSocket('me', socket as unknown as SignalingSocket);
  return { emitted, handlers };
}

const user = (id: string, displayName: string) => ({
  id,
  username: id,
  displayName,
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
});

function incoming(callId: string): CallIncomingEvent {
  return {
    callId,
    from: user('caller', 'Rune Kael'),
    kind: 'AUDIO',
    scope: 'DIRECT',
    conversationId: 'conv-1',
    expiresAt: new Date(Date.now() + 45_000).toISOString(),
  };
}

const participants = [
  {
    userId: 'caller',
    displayName: 'Rune Kael',
    avatarUrl: null,
    state: 'JOINED' as const,
    isMuted: false,
    cameraOn: false,
    screenSharing: false,
    handRaisedAt: null,
    connectionQuality: 'UNKNOWN' as const,
    joinedAt: new Date().toISOString(),
    leftAt: null,
    durationSeconds: null,
  },
  {
    userId: 'me',
    displayName: 'Ashka Vorn',
    avatarUrl: null,
    state: 'JOINED' as const,
    isMuted: false,
    cameraOn: false,
    screenSharing: false,
    handRaisedAt: null,
    connectionQuality: 'UNKNOWN' as const,
    joinedAt: new Date().toISOString(),
    leftAt: null,
    durationSeconds: null,
  },
];

const baseCall = {
  conversationId: 'conv-1',
  kind: 'AUDIO',
  scope: 'DIRECT',
  endReason: null,
  transport: 'P2P',
  initiatorId: 'caller',
  participants,
  startedAt: new Date().toISOString(),
  answeredAt: null,
  endedAt: null,
  durationSeconds: null,
  ringExpiresAt: new Date(Date.now() + 45_000).toISOString(),
} as const;

const ringingCall = { ...baseCall, id: 'call-1', status: 'RINGING' } as unknown as CallDTO;
const activeCall = {
  ...baseCall,
  id: 'call-1',
  status: 'ACTIVE',
  answeredAt: new Date().toISOString(),
} as unknown as CallDTO;

function notification(
  id: string,
  createdAt = new Date().toISOString(),
): CallNotificationDTO {
  return {
    id,
    callId: `call-${id}`,
    conversationId: 'conv-1',
    kind: 'AUDIO',
    outcome: 'DECLINED',
    from: { id: 'peer', displayName: 'Rune Kael', avatarUrl: null },
    createdAt,
    readAt: null,
  };
}

function Badge() {
  const unread = useNotificationStore((state) => state.unreadCount);
  return React.createElement('span', { 'data-testid': 'calls-badge' }, String(unread));
}

function renderFlow() {
  return render(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(CallOverlay),
      React.createElement(Badge),
    ),
  );
}

function send(
  handlers: Map<string, (payload: any) => void>,
  event: string,
  payload: unknown,
) {
  const handler = handlers.get(event);
  if (!handler) throw new Error(`no handler for ${event}`);
  act(() => {
    handler(payload);
  });
}

describe('incoming call banner and Calls badge', () => {
  beforeAll(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    class FakePeerConnection {
      signalingState = 'stable';
      connectionState = 'new';
      localDescription = null;
      remoteDescription = null;
      onicecandidate = null;
      ontrack = null;
      onconnectionstatechange = null;
      addTrack = vi.fn();
      addIceCandidate = vi.fn(async () => {});
      createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'v=0' }));
      createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'v=0' }));
      setLocalDescription = vi.fn(async () => {});
      setRemoteDescription = vi.fn(async () => {});
      close = vi.fn();
      getStats = vi.fn(async () => new Map());
    }
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection);

    const track = { kind: 'audio', enabled: true, stop: vi.fn() };
    Object.defineProperty(window.navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [track],
          getAudioTracks: () => [track],
          getVideoTracks: () => [],
        })),
      },
    });
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    resetCallSession();
    apiGet.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the banner, declines from it, and clears the badge another tab read', () => {
    const { emitted, handlers } = setupSocket();
    renderFlow();

    send(handlers, 'call:incoming', incoming('call-1'));
    expect(screen.getByRole('alertdialog').textContent).toContain('Incoming voice call');
    expect(screen.getByRole('alertdialog').textContent).toContain('Rune Kael');
    expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(emitted.map((entry) => entry.event)).toContain('call:decline');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(useCallStore.getState().phase).toBe('idle');

    // A refusal is the caller's notification; this is the caller's other tab.
    send(handlers, 'call:notification', notification('declined'));
    expect(screen.getByTestId('calls-badge').textContent).toBe('1');

    send(handlers, 'notification:read', { readAt: new Date().toISOString(), unreadCount: 0 });
    expect(screen.getByTestId('calls-badge').textContent).toBe('0');
  });

  it('takes the banner down when the call rings out unanswered', () => {
    const { handlers } = setupSocket();
    renderFlow();

    send(handlers, 'call:incoming', incoming('call-2'));
    expect(screen.queryByRole('alertdialog')).toBeTruthy();

    send(handlers, 'call:ended', {
      callId: 'call-2',
      reason: 'TIMEOUT',
      durationSeconds: null,
    });

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(useCallStore.getState().phase).toBe('idle');
  });

  it('shows a corner Call ended note and takes the next call right away', () => {
    const { emitted, handlers } = setupSocket();
    useCallStore.setState({ phase: 'active', call: activeCall });
    renderFlow();

    send(handlers, 'call:ended', {
      callId: 'call-1',
      reason: 'HANGUP',
      durationSeconds: 9,
    });

    // The call phase is idle right away; only the note stays on screen.
    expect(useCallStore.getState().phase).toBe('idle');
    expect(screen.queryByRole('button', { name: 'End call' })).toBeNull();
    expect(screen.getByText('Call ended')).toBeTruthy();
    // The reason is a sentence, not the raw server enum "HANGUP".
    expect(screen.getByText('The other person ended the call')).toBeTruthy();
    expect(screen.queryByText('hangup')).toBeNull();
    // The note offers a redial for the same ten seconds it is visible.
    expect(screen.getByRole('button', { name: 'Call again' })).toBeTruthy();

    send(handlers, 'call:incoming', incoming('call-9'));
    expect(screen.getByRole('alertdialog').textContent).toContain('Incoming voice call');
    expect(emitted.map((entry) => entry.event)).not.toContain('call:busy');
    expect(screen.queryByText('Call ended')).toBeNull();
  });

  it('shows a plain note when I hang up my own call', () => {
    setupSocket();
    useCallStore.setState({ phase: 'active', call: activeCall });
    renderFlow();

    fireEvent.click(screen.getByRole('button', { name: 'End call' }));

    expect(useCallStore.getState().phase).toBe('idle');
    expect(screen.getByText('Call ended')).toBeTruthy();
    expect(screen.getByText('You ended the call')).toBeTruthy();
  });

  it('accepts from the banner and opens the active call', async () => {
    const { emitted, handlers } = setupSocket();
    apiGet.mockResolvedValue({ call: ringingCall, turn: null } as CallCredentialsDTO);
    renderFlow();

    send(handlers, 'call:incoming', incoming('call-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(emitted.map((entry) => entry.event)).toContain('call:accept');
    expect(useCallStore.getState().phase).toBe('connecting');
    expect(screen.getByRole('button', { name: 'End call' })).toBeTruthy();
  });

  it('moves focus to Accept when a call rings and gives it back after a decline', () => {
    const { handlers } = setupSocket();
    renderFlow();
    const other = document.createElement('button');
    document.body.appendChild(other);
    other.focus();

    send(handlers, 'call:incoming', incoming('call-1'));
    const accept = screen.getByRole('button', { name: 'Accept' });
    const decline = screen.getByRole('button', { name: 'Decline' });
    expect(document.activeElement).toBe(accept);
    // 44 px targets for both answer buttons.
    expect(accept.className).toContain('min-h-11');
    expect(decline.className).toContain('min-h-11');

    fireEvent.click(decline);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});
