// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { AttachmentDTO, ConversationDTO } from '@voidlink/shared';

import { Composer } from './Composer';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { useToastStore } from '../../store/toast';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const uploadMediaMock = vi.hoisted(() => vi.fn());
const recorderMock = vi.hoisted(() => ({
  state: { recording: false },
  rerender: null as null | (() => void),
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock('../../lib/socket', () => ({
  getChatSocket: () => ({ connected: true, emit: vi.fn() }),
  getSignalingSocket: () => null,
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  ApiError: class ApiError extends Error {},
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('../../lib/media', () => ({
  uploadMedia: uploadMediaMock,
}));

vi.mock('../../hooks/useVoiceRecorder', async () => {
  const ReactModule = await import('react');
  return {
    useVoiceRecorder: () => {
      const [, force] = ReactModule.useReducer((count: number) => count + 1, 0);
      recorderMock.rerender = () => force();
      return {
        recording: recorderMock.state.recording,
        elapsedMs: 1200,
        levels: [0.3, 0.6],
        error: null,
        start: recorderMock.start,
        stop: recorderMock.stop,
        cancel: recorderMock.cancel,
      };
    },
  };
});

const me = {
  id: 'me',
  username: 'me',
  displayName: 'Me',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};
const peer = {
  id: 'rune',
  username: 'rune',
  displayName: 'Rune',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

const conversation = {
  id: 'c1',
  type: 'DIRECT',
  title: null,
  avatarUrl: null,
  lastMessageAt: null,
  unreadCount: 0,
  participants: [me, peer],
  peer,
  lastMessage: null,
} as ConversationDTO;

const clip = {
  blob: new Blob(['voice'], { type: 'audio/webm' }),
  mimeType: 'audio/webm',
  durationMs: 1500,
  waveform: [0.2, 0.5],
};

const voiceAttachment: AttachmentDTO = {
  id: 'att-voice',
  kind: 'VOICE',
  mimeType: 'audio/webm',
  sizeBytes: 20,
  width: null,
  height: null,
  durationMs: 1500,
  blurhash: null,
  waveform: [0.2, 0.5],
  url: 'https://example.test/voice.webm',
  thumbnailUrl: null,
  viewOnce: false,
  openedAt: null,
};

const photoAttachment: AttachmentDTO = {
  id: 'att-photo',
  kind: 'IMAGE',
  mimeType: 'image/png',
  sizeBytes: 2048,
  width: 100,
  height: 80,
  durationMs: null,
  blurhash: null,
  waveform: null,
  url: 'https://example.test/photo.png',
  thumbnailUrl: 'https://example.test/thumb.png',
  viewOnce: false,
  openedAt: null,
};

let sendMock = vi.fn();

function renderComposer() {
  return render(React.createElement(Composer, { conversation }));
}

function micButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Record a voice message' });
}

async function holdAndRelease() {
  await act(async () => {
    fireEvent.pointerDown(micButton(), {
      pointerType: 'touch',
      pointerId: 1,
      clientX: 200,
      clientY: 300,
    });
  });
  await act(async () => {
    fireEvent.pointerUp(window, {
      pointerType: 'touch',
      pointerId: 1,
      clientX: 200,
      clientY: 300,
    });
  });
}

describe('composer recording, previews and uploads', () => {
  beforeEach(() => {
    localStorage.clear();
    uploadMediaMock.mockReset();
    sendMock = vi.fn().mockResolvedValue(undefined);
    recorderMock.state.recording = false;
    recorderMock.start.mockReset().mockImplementation(async () => {
      recorderMock.state.recording = true;
      recorderMock.rerender?.();
      return true;
    });
    recorderMock.stop.mockReset().mockImplementation(async () => {
      recorderMock.state.recording = false;
      recorderMock.rerender?.();
      return clip;
    });
    recorderMock.cancel.mockReset().mockImplementation(() => {
      recorderMock.state.recording = false;
      recorderMock.rerender?.();
    });
    (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = vi.fn();
    useToastStore.getState().clear();
    useAuthStore.setState({
      user: {
        id: 'me',
        username: 'me',
        displayName: 'Me',
        email: 'me@voidlink.test',
        role: 'USER',
        avatarUrl: null,
      },
    });
    useChatStore.setState({
      userId: 'me',
      activeId: 'c1',
      online: true,
      conversations: [conversation],
      messages: { c1: [] },
      typing: {},
      sendErrors: {},
      reactionErrors: {},
      editErrors: {},
      focus: null,
      replyTarget: null,
      editTarget: null,
      send: sendMock,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the first-use mic hint with 44 px controls and remembers its dismissal', () => {
    renderComposer();
    expect(screen.getByTestId('voice-hint').textContent).toContain(
      'Hold to record, slide to cancel',
    );
    expect(screen.getByRole('button', { name: 'Attach media' }).className).toContain('h-11');
    expect(screen.getByRole('button', { name: 'Attach media' }).className).toContain('w-11');
    expect(micButton().className).toContain('h-11');
    expect(micButton().className).toContain('w-11');
    expect(screen.getByRole('button', { name: 'Send message' }).className).toContain('h-11');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss recording hint' }));
    expect(screen.queryByTestId('voice-hint')).toBeNull();
    expect(localStorage.getItem('voidlink.voice-hint-seen')).toBe('1');

    cleanup();
    renderComposer();
    expect(screen.queryByTestId('voice-hint')).toBeNull();
  });

  it('holds the mic to record, cancels on a left slide, and releases into a preview', async () => {
    renderComposer();
    await act(async () => {
      fireEvent.pointerDown(micButton(), {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 200,
        clientY: 300,
      });
    });
    expect(recorderMock.start).toHaveBeenCalled();
    expect(screen.queryByTestId('voice-hint')).toBeNull();
    const bar = screen.getByTestId('recording-bar');
    expect(bar.textContent).toContain('Slide left to cancel');
    expect(within(bar).getByRole('button', { name: 'Cancel recording' })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: 'Finish recording' })).toBeTruthy();

    fireEvent.pointerMove(window, {
      pointerType: 'touch',
      pointerId: 1,
      clientX: 100,
      clientY: 300,
    });
    expect(recorderMock.cancel).toHaveBeenCalled();
    expect(screen.queryByTestId('recording-bar')).toBeNull();

    await holdAndRelease();
    expect(recorderMock.stop).toHaveBeenCalled();
    expect(screen.getByTestId('voice-preview').textContent).toContain('Voice note preview');
    expect(screen.getByRole('button', { name: 'Send voice note' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete recording' })).toBeTruthy();
    expect(uploadMediaMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete recording' }));
    expect(screen.queryByTestId('voice-preview')).toBeNull();
    expect(screen.getByLabelText('Message text')).toBeTruthy();
  });

  it('starts and ends a recording from a click path (keyboard and screen reader)', async () => {
    renderComposer();
    await act(async () => {
      fireEvent.click(micButton());
    });
    expect(screen.getByTestId('recording-bar')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel recording' }));
    });
    expect(recorderMock.cancel).toHaveBeenCalled();
    expect(screen.queryByTestId('recording-bar')).toBeNull();
    expect(screen.queryByTestId('voice-preview')).toBeNull();

    await act(async () => {
      fireEvent.click(micButton());
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Finish recording' }));
    });
    expect(screen.getByTestId('voice-preview')).toBeTruthy();
  });

  it('previews a voice note before upload, and Cancel upload stops it', async () => {
    const signals: Array<AbortSignal | null> = [];
    uploadMediaMock.mockImplementation(
      (_file: File, options: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signals.push(options.signal ?? null);
          options.signal?.addEventListener('abort', () => {
            const error = new Error('Upload cancelled');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );
    renderComposer();
    await holdAndRelease();
    expect(uploadMediaMock).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send voice note' }));
      await Promise.resolve();
    });
    expect(uploadMediaMock).toHaveBeenCalledTimes(1);
    expect(uploadMediaMock.mock.calls[0]?.[1]).toMatchObject({
      kind: 'VOICE',
      durationMs: 1500,
      waveform: [0.2, 0.5],
    });
    expect(signals[0]).toBeTruthy();
    expect(screen.getByText('Voice note')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Upload progress' })).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel upload' }));
      await Promise.resolve();
    });
    expect(signals[0]?.aborted).toBe(true);
    expect(useToastStore.getState().toasts.some((toast) => toast.message === 'Upload cancelled.')).toBe(
      true,
    );
    expect(screen.getByTestId('voice-preview')).toBeTruthy();
    expect(sendMock).not.toHaveBeenCalled();

    uploadMediaMock.mockReset().mockResolvedValue(voiceAttachment);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send voice note' }));
    });
    expect(sendMock).toHaveBeenCalledWith('', [voiceAttachment], {});
    expect(screen.queryByTestId('voice-preview')).toBeNull();
  });

  it('shows a Cancel upload button during a file upload and aborts on press', async () => {
    const signals: Array<AbortSignal | null> = [];
    uploadMediaMock.mockImplementation(
      (_file: File, options: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signals.push(options.signal ?? null);
          options.signal?.addEventListener('abort', () => {
            const error = new Error('Upload cancelled');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );
    renderComposer();
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('Attach media files'), {
      target: { files: [file] },
    });
    expect(uploadMediaMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('notes.txt')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel upload' }));
      await Promise.resolve();
    });
    expect(signals[0]?.aborted).toBe(true);
    expect(useToastStore.getState().toasts.some((toast) => toast.message === 'Upload cancelled.')).toBe(
      true,
    );
    expect(screen.queryByText('notes.txt')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove attachment' })).toBeNull();
  });

  it('shows a photo preview before sending, opens the viewer, and reports upload errors', async () => {
    uploadMediaMock.mockReset().mockResolvedValue(photoAttachment);
    renderComposer();
    const file = new File(['img'], 'photo.png', { type: 'image/png' });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Attach media files'), {
        target: { files: [file] },
      });
    });

    const previewButton = screen.getByRole('button', {
      name: 'Preview photo before sending',
    });
    expect(previewButton.querySelector('img')?.getAttribute('src')).toBe(
      'https://example.test/thumb.png',
    );
    expect(previewButton.textContent).toContain('Preview');

    fireEvent.click(previewButton);
    const viewer = screen.getByRole('dialog', { name: 'Media viewer' });
    expect(within(viewer).getByRole('img').getAttribute('src')).toBe(
      'https://example.test/photo.png',
    );
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close media' }));
    expect(screen.queryByRole('dialog', { name: 'Media viewer' })).toBeNull();

    uploadMediaMock.mockRejectedValueOnce(new Error('Upload failed (500)'));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Attach media files'), {
        target: { files: [new File(['x'], 'big.bin', { type: 'application/octet-stream' })] },
      });
    });
    expect(screen.getByRole('alert').textContent).toBe('Upload failed (500)');
  });

  it('offers Retry and Remove for a failed upload', async () => {
    uploadMediaMock.mockReset();
    uploadMediaMock
      .mockRejectedValueOnce(new Error('Upload failed (500)'))
      .mockResolvedValueOnce(photoAttachment);
    renderComposer();
    const file = new File(['img'], 'photo.png', { type: 'image/png' });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Attach media files'), {
        target: { files: [file] },
      });
    });

    const retry = screen.getByRole('button', { name: 'Retry upload photo.png' });
    const remove = screen.getByRole('button', { name: 'Remove failed upload photo.png' });
    expect(retry.className).toContain('min-h-11');
    expect(remove.className).toContain('min-h-11');
    expect(screen.getByTestId('failed-uploads').textContent).toContain('Upload failed (500)');

    await act(async () => {
      fireEvent.click(retry);
      await Promise.resolve();
    });
    expect(uploadMediaMock).toHaveBeenCalledTimes(2);
    expect(uploadMediaMock.mock.calls[1]?.[0]).toBe(file);
    expect(screen.queryByTestId('failed-uploads')).toBeNull();
    expect(screen.getByRole('button', { name: 'Preview photo before sending' })).toBeTruthy();

    uploadMediaMock.mockReset().mockRejectedValueOnce(new Error('Upload failed (502)'));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Attach media files'), {
        target: { files: [new File(['y'], 'drop.bin', { type: 'application/octet-stream' })] },
      });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove failed upload drop.bin' }));
    expect(screen.queryByTestId('failed-uploads')).toBeNull();
  });

  it('says Reconnecting in the composer while the socket retries', () => {
    useChatStore.setState({ online: false, reconnecting: true });
    renderComposer();
    expect(screen.getByRole('status').textContent).toContain('Reconnecting…');
    expect(screen.getByRole('status').textContent).not.toContain('You are offline');
  });

  it('keeps a draft per chat on this device and clears it after send (WP-F F7)', async () => {
    renderComposer();
    const input = screen.getByLabelText('Message text') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'half typed note' } });
    expect(localStorage.getItem('voidlink:draft:me:c1')).toBe('half typed note');

    // Another chat shows its own draft, not this chat's text.
    cleanup();
    localStorage.setItem('voidlink:draft:me:c2', 'other chat draft');
    const second = { ...conversation, id: 'c2' } as ConversationDTO;
    useChatStore.setState({ activeId: 'c2', messages: { c1: [], c2: [] } });
    render(React.createElement(Composer, { conversation: second }));
    expect((screen.getByLabelText('Message text') as HTMLTextAreaElement).value).toBe(
      'other chat draft',
    );

    // Back to the first chat: its draft is still there.
    cleanup();
    useChatStore.setState({ activeId: 'c1', messages: { c1: [] } });
    renderComposer();
    expect((screen.getByLabelText('Message text') as HTMLTextAreaElement).value).toBe(
      'half typed note',
    );

    // Sending clears the draft for that chat and keeps the other chat's draft.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    });
    expect(sendMock).toHaveBeenCalled();
    expect(localStorage.getItem('voidlink:draft:me:c1')).toBeNull();
    expect(localStorage.getItem('voidlink:draft:me:c2')).toBe('other chat draft');
  });
});
