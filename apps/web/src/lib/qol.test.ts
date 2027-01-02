// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { draftKey, readDraft, writeDraft } from './drafts';
import {
  CHAT_LOOK_EVENT,
  DEFAULT_CHAT_LOOK,
  chatLookKey,
  readChatLook,
  writeChatLook,
} from './chatLook';

describe('per-chat drafts on this device (WP-F F7)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('stores one draft per account and chat and removes it when empty', () => {
    expect(readDraft('me', 'c1')).toBe('');
    writeDraft('me', 'c1', 'half a thought');
    writeDraft('me', 'c2', 'other chat');
    expect(localStorage.getItem(draftKey('me', 'c1'))).toBe('half a thought');
    expect(readDraft('me', 'c1')).toBe('half a thought');
    expect(readDraft('me', 'c2')).toBe('other chat');
    // Another account on the same device sees no draft from this one.
    expect(readDraft('other', 'c1')).toBe('');

    writeDraft('me', 'c1', '');
    expect(readDraft('me', 'c1')).toBe('');
    expect(localStorage.getItem(draftKey('me', 'c1'))).toBeNull();
  });

  it('caps a very long draft and ignores blocked storage', () => {
    writeDraft('me', 'c1', 'x'.repeat(5000));
    expect(readDraft('me', 'c1')).toHaveLength(4000);

    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readDraft('me', 'c1')).toBe('');
    spy.mockRestore();
  });
});

describe('per-chat look on this device (WP-F F7)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returns the default look and stores a chosen accent and wallpaper per chat', () => {
    expect(readChatLook('me', 'c1')).toEqual(DEFAULT_CHAT_LOOK);
    writeChatLook('me', 'c1', { accent: 'emerald', wallpaper: 'dots' });
    expect(readChatLook('me', 'c1')).toEqual({ accent: 'emerald', wallpaper: 'dots' });
    expect(readChatLook('me', 'c2')).toEqual(DEFAULT_CHAT_LOOK);
    expect(JSON.parse(localStorage.getItem(chatLookKey('me', 'c1'))!)).toEqual({
      accent: 'emerald',
      wallpaper: 'dots',
    });
  });

  it('falls back on bad stored values and announces each change', () => {
    localStorage.setItem(chatLookKey('me', 'c1'), 'not json');
    expect(readChatLook('me', 'c1')).toEqual(DEFAULT_CHAT_LOOK);
    localStorage.setItem(chatLookKey('me', 'c1'), JSON.stringify({ accent: 'neon', wallpaper: 'checker' }));
    expect(readChatLook('me', 'c1')).toEqual(DEFAULT_CHAT_LOOK);

    const seen = vi.fn();
    window.addEventListener(CHAT_LOOK_EVENT, seen);
    writeChatLook('me', 'c1', { accent: 'gold', wallpaper: 'grid' });
    window.removeEventListener(CHAT_LOOK_EVENT, seen);
    expect(seen).toHaveBeenCalledTimes(1);
    const detail = (seen.mock.calls[0]![0] as CustomEvent).detail;
    expect(detail).toEqual({
      conversationId: 'c1',
      look: { accent: 'gold', wallpaper: 'grid' },
    });
  });
});
