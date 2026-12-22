// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CallDTO } from '@voidlink/shared';

const start = vi.hoisted(() => vi.fn(async () => {}));
const joinExisting = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('../../store/call', () => ({
  useCallStore: { getState: () => ({ start, joinExisting }) },
}));

import { PreCallDialog } from './PreCallDialog';
import {
  hasSeenCallCheck,
  markCallCheckSeen,
  requestCall,
  usePreCallStore,
} from '../../store/precall';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

interface BrowserStub {
  secure?: boolean;
  media?: boolean;
  rtc?: boolean;
  mic?: PermissionState;
  camera?: PermissionState;
  devices?: { kind: MediaDeviceKind; label: string }[];
}

function stubBrowser({
  secure = true,
  media = true,
  rtc = true,
  mic = 'prompt',
  camera = 'prompt',
  devices = [],
}: BrowserStub = {}) {
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: secure });
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: media
      ? {
          getUserMedia: vi.fn(),
          enumerateDevices: vi.fn(async () =>
            devices.map((device, index) => ({
              ...device,
              deviceId: `device-${index}`,
              groupId: '',
              toJSON: () => ({}),
            })),
          ),
        }
      : undefined,
  });
  vi.stubGlobal('RTCPeerConnection', rtc ? class {} : undefined);
  Object.defineProperty(window.navigator, 'permissions', {
    configurable: true,
    value: {
      query: vi.fn(async ({ name }: { name: string }) => ({
        state: name === 'microphone' ? mic : camera,
      })),
    },
  });
}

const voice = {
  type: 'start' as const,
  conversationId: 'conv-1',
  kind: 'AUDIO' as const,
  scope: 'DIRECT' as const,
  title: 'Rune Kael',
};

const groupCall = {
  id: 'call-g',
  conversationId: 'conv-g',
  kind: 'AUDIO',
  scope: 'GROUP',
  status: 'ACTIVE',
  initiatorId: 'p1',
  participants: [],
} as unknown as CallDTO;

describe('pre-call check', () => {
  beforeEach(() => {
    localStorage.clear();
    usePreCallStore.setState({ open: false, pending: null, problem: null });
    start.mockClear();
    joinExisting.mockClear();
    stubBrowser();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('explains the first call, lists the microphone, then starts on Start call', async () => {
    stubBrowser({ devices: [{ kind: 'audioinput', label: 'USB Mic' }] });
    render(React.createElement(PreCallDialog));

    requestCall(voice);

    const dialog = await screen.findByRole('dialog', {
      name: 'Start a voice call with Rune Kael?',
    });
    expect(dialog.textContent).toContain('Your browser will ask to use your microphone.');
    await waitFor(() =>
      expect(screen.getByTestId('precall-microphone').textContent).toBe('USB Mic'),
    );
    expect(start).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));

    expect(start).toHaveBeenCalledWith('conv-1', 'AUDIO', 'DIRECT');
    expect(hasSeenCallCheck()).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('starts later calls at once when the explainer was already accepted', async () => {
    markCallCheckSeen();
    render(React.createElement(PreCallDialog));

    requestCall({ ...voice, kind: 'VIDEO' });

    await waitFor(() =>
      expect(start).toHaveBeenCalledWith('conv-1', 'VIDEO', 'DIRECT'),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('names the camera in a video explainer', async () => {
    stubBrowser({
      devices: [
        { kind: 'audioinput', label: 'Built-in Mic' },
        { kind: 'videoinput', label: 'Front Camera' },
      ],
    });
    render(React.createElement(PreCallDialog));

    requestCall({ ...voice, kind: 'VIDEO' });

    const dialog = await screen.findByRole('dialog', {
      name: 'Start a video call with Rune Kael?',
    });
    expect(dialog.textContent).toContain('microphone and camera');
    await waitFor(() =>
      expect(screen.getByTestId('precall-camera').textContent).toBe('Front Camera'),
    );
  });

  it('asks before joining a group call and joins on Join call', async () => {
    render(React.createElement(PreCallDialog));

    requestCall({ type: 'join', call: groupCall, title: 'Family' });

    await screen.findByRole('dialog', { name: 'Join the call?' });
    fireEvent.click(screen.getByRole('button', { name: 'Join call' }));

    expect(joinExisting).toHaveBeenCalledWith(groupCall);
    expect(start).not.toHaveBeenCalled();
  });

  it('Cancel closes the explainer without starting the call or remembering it', async () => {
    render(React.createElement(PreCallDialog));
    requestCall(voice);
    await screen.findByRole('dialog', { name: 'Start a voice call with Rune Kael?' });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(start).not.toHaveBeenCalled();
    expect(hasSeenCallCheck()).toBe(false);
    expect(usePreCallStore.getState().open).toBe(false);
  });

  it('shows how to allow a blocked microphone, and starts after Try again', async () => {
    stubBrowser({ mic: 'denied' });
    markCallCheckSeen();
    render(React.createElement(PreCallDialog));

    requestCall(voice);

    const dialog = await screen.findByRole('dialog', { name: 'Allow the microphone' });
    expect(dialog.textContent).toContain('site settings');
    expect(screen.queryByRole('button', { name: 'Start call' })).toBeNull();
    expect(start).not.toHaveBeenCalled();

    // The person allowed the microphone in the site settings.
    stubBrowser({ mic: 'prompt' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(start).toHaveBeenCalledWith('conv-1', 'AUDIO', 'DIRECT'));
  });

  it('a blocked camera stops a video call but not a voice call', async () => {
    stubBrowser({ camera: 'denied' });
    markCallCheckSeen();
    render(React.createElement(PreCallDialog));

    requestCall({ ...voice, kind: 'VIDEO' });
    await screen.findByRole('dialog', { name: 'Allow the camera' });
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(usePreCallStore.getState().open).toBe(false);

    requestCall(voice);
    await waitFor(() => expect(start).toHaveBeenCalledWith('conv-1', 'AUDIO', 'DIRECT'));
  });

  it('explains that calls need HTTPS on a plain HTTP page', async () => {
    stubBrowser({ secure: false });
    markCallCheckSeen();
    render(React.createElement(PreCallDialog));

    requestCall(voice);

    const dialog = await screen.findByRole('dialog', {
      name: 'Calls need a secure connection',
    });
    expect(dialog.textContent).toContain('https://');
    expect(start).not.toHaveBeenCalled();

    stubBrowser({ secure: true });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(start).toHaveBeenCalledWith('conv-1', 'AUDIO', 'DIRECT'));
  });

  it('says when the browser cannot make calls and offers only Close', async () => {
    stubBrowser({ rtc: false });
    render(React.createElement(PreCallDialog));

    requestCall(voice);

    await screen.findByRole('dialog', { name: 'This browser cannot make calls' });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(start).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(hasSeenCallCheck()).toBe(false);
  });
});
