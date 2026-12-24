// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CallDTO } from '@voidlink/shared';
import type { SignalingSocket } from '../lib/socket';

const apiGet = vi.hoisted(() => vi.fn());
const chatState = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../store/auth', () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) =>
    selector({ user: { id: 'me' } }),
}));
vi.mock('../store/chat', () => ({
  useChatStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector(chatState.current),
}));
vi.mock('../components/chat/ConversationList', () => ({ ConversationList: () => null }));
vi.mock('../components/chat/MessageList', () => ({ MessageList: () => null }));
vi.mock('../components/chat/Composer', () => ({ Composer: () => null }));
vi.mock('../components/chat/PeerPanel', () => ({ PeerPanel: () => null }));
vi.mock('../components/chat/NewConversationModal', () => ({ NewConversationModal: () => null }));
vi.mock('../components/chat/SearchPanel', () => ({ SearchPanel: () => null }));

import { CallsScreen } from './CallsScreen';
import { ChatsScreen } from './ChatsScreen';
import { PreCallDialog } from '../components/call/PreCallDialog';
import { bindCallSocket, resetCallSession, useCallStore } from '../store/call';
import { usePreCallStore } from '../store/precall';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const participants = [
  {
    userId: 'peer',
    displayName: 'Rune Kael',
    avatarUrl: null,
    state: 'JOINED' as const,
  },
  { userId: 'me', displayName: 'Ashka Vorn', avatarUrl: null, state: 'JOINED' as const },
];

const historyCall = {
  id: 'call-old',
  conversationId: 'conv-1',
  kind: 'AUDIO',
  scope: 'DIRECT',
  status: 'ENDED',
  initiatorId: 'me',
  participants,
  startedAt: '2026-12-20T17:35:40.000Z',
  durationSeconds: 12,
} as unknown as CallDTO;

const conversation = {
  id: 'conv-1',
  type: 'DIRECT',
  title: null,
  avatarUrl: null,
  peer: {
    id: 'peer',
    username: 'rune',
    displayName: 'Rune Kael',
    avatarUrl: null,
    presence: 'ONLINE',
    lastSeenAt: null,
  },
  participants,
};

describe('starting a call from the Calls and Chats screens', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'RTCPeerConnection',
      class {
        signalingState = 'stable';
        connectionState = 'new';
        close = vi.fn();
      },
    );
    // The permission prompt stays open: start() stays in the outgoing phase.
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
    usePreCallStore.setState({ open: false, pending: null, problem: null });
    localStorage.clear();
    apiGet.mockReset();
    bindCallSocket('me', {
      connected: true,
      on: vi.fn(),
      emit: vi.fn(),
    } as unknown as SignalingSocket);
  });

  afterEach(() => {
    cleanup();
  });

  it('a call-back row opens the pre-call explainer and starts after Start call', async () => {
    apiGet.mockResolvedValue({ calls: [historyCall], nextCursor: null, hasMore: false });
    render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(CallsScreen),
        React.createElement(PreCallDialog),
      ),
    );

    const row = await screen.findByRole('button', { name: /Call back Rune Kael, audio call/ });
    fireEvent.click(row);

    await screen.findByRole('dialog', { name: 'Start a voice call with Rune Kael?' });
    expect(useCallStore.getState().phase).toBe('idle');

    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));

    expect(useCallStore.getState().phase).toBe('outgoing');
  });

  it('the chat header call buttons are 44 px and go through the pre-call explainer', async () => {
    chatState.current = {
      activeId: 'conv-1',
      conversations: [conversation],
      presence: {},
      closeActive: vi.fn(),
      online: true,
    };
    render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(ChatsScreen),
        React.createElement(PreCallDialog),
      ),
    );

    const videoButton = screen.getByRole('button', { name: 'Start a video call' });
    expect(videoButton.className).toContain('h-11');
    // The phone gap is tight so a peer or group name fits between the 44 px
    // back button and the details and call buttons (search and new chat live on
    // the list header, WP-P2). The row inside the header is the centred chat
    // column (WP-P4), so the gaps live there.
    const header = screen.getByRole('heading', { name: 'Rune Kael' }).closest('header');
    const row = (header?.firstElementChild?.className ?? '').split(/\s+/);
    expect(row).toContain('gap-1');
    expect(row).toContain('sm:gap-3');
    expect(row).toContain('max-w-[840px]');
    expect(row).toContain('mx-auto');
    fireEvent.click(videoButton);

    await screen.findByRole('dialog', { name: 'Start a video call with Rune Kael?' });
    expect(screen.getByTestId('precall-camera')).toBeTruthy();
    expect(useCallStore.getState().phase).toBe('idle');

    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    expect(useCallStore.getState().phase).toBe('outgoing');
  });
});
