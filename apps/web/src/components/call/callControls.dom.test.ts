// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CallDTO } from '@voidlink/shared';
import type { SignalingSocket } from '../../lib/socket';

vi.mock('../../lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../lib/ringtone', () => ({ startRingtone: vi.fn(), stopRingtone: vi.fn() }));

import { CallOverlay } from './CallOverlay';
import { PreCallDialog } from './PreCallDialog';
import { useCallStore, bindCallSocket, resetCallSession } from '../../store/call';
import { useGroupCallStore } from '../../store/groupCall';
import { usePreCallStore } from '../../store/precall';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function setupSocket() {
  const socket = {
    connected: true,
    on: vi.fn(),
    emit: vi.fn(),
  };
  bindCallSocket('me', socket as unknown as SignalingSocket);
  return socket;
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

function callOf(overrides: Record<string, unknown> = {}): CallDTO {
  return {
    id: 'call-1',
    conversationId: 'conv-1',
    kind: 'VIDEO',
    scope: 'DIRECT',
    status: 'ACTIVE',
    endReason: null,
    transport: 'P2P',
    initiatorId: 'me',
    participants,
    startedAt: new Date().toISOString(),
    answeredAt: new Date().toISOString(),
    endedAt: null,
    durationSeconds: null,
    ringExpiresAt: new Date(Date.now() + 45_000).toISOString(),
    ...overrides,
  } as unknown as CallDTO;
}

const videoCall = callOf();
const audioCall = callOf({ kind: 'AUDIO' });
const groupCall = callOf({ conversationId: 'conv-g', scope: 'GROUP', kind: 'VIDEO' });

describe('call overlay controls and states', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'RTCPeerConnection',
      class {
        signalingState = 'stable';
        connectionState = 'new';
        close = vi.fn();
      },
    );
    // The permission prompt stays open in these tests: start() reaches the
    // outgoing phase at once and keeps ringing there.
    const getUserMedia = vi.fn(() => new Promise<MediaStream>(() => {}));
    Object.defineProperty(window.navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia, enumerateDevices: vi.fn(async () => []) },
    });
    Object.defineProperty(window.navigator, 'permissions', {
      configurable: true,
      value: { query: vi.fn(async () => ({ state: 'prompt' })) },
    });
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    resetCallSession();
    useGroupCallStore.getState().leave();
    usePreCallStore.setState({ open: false, pending: null, problem: null });
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows worded 44 px controls for a video call, with End call set apart', () => {
    setupSocket();
    useCallStore.setState({ phase: 'connecting', call: videoCall, cameraOn: true });
    render(React.createElement(CallOverlay));

    const mute = screen.getByRole('button', { name: 'Mute' });
    const camera = screen.getByRole('button', { name: 'Video off' });
    const share = screen.getByRole('button', { name: 'Share screen' });
    const end = screen.getByRole('button', { name: 'End call' });

    for (const button of [mute, camera, share, end]) {
      expect(button.className).toContain('min-h-14');
      expect(button.className).toContain('text-xs');
    }
    expect(end.getAttribute('data-testid')).toBe('call-end');
    const divider = screen.getByTestId('end-call-divider');
    // The divider and the end button share one wrapper, so a wrap on a narrow
    // phone moves them together instead of leaving the divider alone.
    expect(divider.parentElement).toBe(end.parentElement);
    expect(divider.parentElement).not.toBe(screen.getByTestId('call-controls'));
    for (const button of [mute, camera, share, end]) {
      expect(button.className).toContain('shrink-0');
      expect(button.className).toContain('whitespace-nowrap');
    }

    fireEvent.click(mute);
    expect(useCallStore.getState().muted).toBe(true);
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeTruthy();

    fireEvent.click(camera);
    expect(useCallStore.getState().cameraOn).toBe(false);
    expect(screen.getByRole('button', { name: 'Video on' })).toBeTruthy();
  });

  it('keeps a voice call to Mute and End call only', () => {
    setupSocket();
    useCallStore.setState({ phase: 'connecting', call: audioCall });
    render(React.createElement(CallOverlay));

    expect(screen.getByRole('button', { name: 'Mute' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End call' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Video off' })).toBeNull();
  });

  it('words the ringing, connecting and connected states and announces them', () => {
    setupSocket();
    useCallStore.setState({ phase: 'outgoing', call: audioCall, answeredAtMs: null });
    render(React.createElement(CallOverlay));

    expect(screen.getByTestId('call-timer').textContent).toBe('Ringing…');
    expect(screen.getByTestId('call-status-live').textContent).toBe('Calling Rune Kael');

    act(() => useCallStore.setState({ phase: 'connecting' }));
    expect(screen.getByTestId('call-timer').textContent).toBe('Connecting…');
    expect(screen.getByTestId('call-status-live').textContent).toBe('Connecting');

    act(() =>
      useCallStore.setState({ phase: 'active', answeredAtMs: Date.now(), quality: 'GOOD' }),
    );
    expect(screen.getByTestId('call-timer').textContent).toBe('0:00');
    expect(screen.getByTestId('call-status-live').textContent).toBe('Connected');
    expect(screen.getByText('Connection: Good')).toBeTruthy();
  });

  it('shows a weak connection prompt only when the connection is poor', () => {
    setupSocket();
    useCallStore.setState({
      phase: 'active',
      call: audioCall,
      answeredAtMs: Date.now(),
      quality: 'GOOD',
      qualityStats: null,
    });
    render(React.createElement(CallOverlay));
    expect(screen.queryByTestId('weak-connection')).toBeNull();

    act(() => useCallStore.setState({ quality: 'POOR', qualityStats: { rtt: 620, loss: 0.12 } }));

    expect(screen.getByTestId('weak-connection').textContent).toContain('Weak connection');
    expect(screen.getByLabelText(/Connection quality: Poor/)).toBeTruthy();
  });

  it('offers Call again for ten seconds, which asks the pre-call check first', async () => {
    setupSocket();
    useCallStore.setState({ phase: 'active', call: audioCall, answeredAtMs: Date.now() });
    render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(CallOverlay),
        React.createElement(PreCallDialog),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'End call' }));

    expect(screen.getByText('Call ended')).toBeTruthy();
    expect(screen.getByText('You ended the call')).toBeTruthy();
    const again = screen.getByRole('button', { name: 'Call again' });
    expect(again.className).toContain('min-h-11');

    fireEvent.click(again);

    await screen.findByRole('dialog', { name: 'Start a voice call with Rune Kael?' });
    expect(useCallStore.getState().phase).toBe('idle');
  });

  it('uses the same worded controls in a group call and offers Rejoin while it runs', async () => {
    setupSocket();
    useCallStore.setState({ phase: 'active', call: groupCall, answeredAtMs: Date.now() });
    useGroupCallStore.setState({
      connected: true,
      tiles: [],
      answeredAtMs: Date.now(),
      cameraOn: true,
    });
    render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(CallOverlay),
        React.createElement(PreCallDialog),
      ),
    );

    expect(screen.getByTestId('group-call')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mute' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Video off' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share screen' })).toBeTruthy();
    const leave = screen.getByRole('button', { name: 'Leave call' });
    expect(leave.getAttribute('data-testid')).toBe('group-hangup');
    expect(screen.getByTestId('group-timer')).toBeTruthy();

    fireEvent.click(leave);
    expect(useCallStore.getState().endedReason).toBe('LEFT_GROUP');
    expect(screen.queryByRole('button', { name: 'Rejoin' })).toBeNull();

    // The group call still runs for the others, so Rejoin appears.
    act(() => useCallStore.setState({ groupCalls: { 'conv-g': groupCall } }));
    fireEvent.click(screen.getByRole('button', { name: 'Rejoin' }));

    await screen.findByRole('dialog', { name: 'Join the call?' });
    await waitFor(() => expect(usePreCallStore.getState().open).toBe(true));
  });
});
