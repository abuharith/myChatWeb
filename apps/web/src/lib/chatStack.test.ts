import { describe, expect, it } from 'vitest';
import { CHAT_HISTORY_KEY, chatHistoryEntry, isChatHistoryEntry } from './chatStack';

describe('chat history entries', () => {
  it('marks a chat entry with its conversation id', () => {
    const entry = chatHistoryEntry('conv-1');
    expect(entry).toEqual({ [CHAT_HISTORY_KEY]: 'chat', conversationId: 'conv-1' });
    expect(isChatHistoryEntry(entry)).toBe(true);
  });

  it('ignores the first page entry, foreign state and malformed objects', () => {
    expect(isChatHistoryEntry(null)).toBe(false);
    expect(isChatHistoryEntry(undefined)).toBe(false);
    expect(isChatHistoryEntry('chat')).toBe(false);
    expect(isChatHistoryEntry({})).toBe(false);
    expect(isChatHistoryEntry({ [CHAT_HISTORY_KEY]: 'chat' })).toBe(false);
    expect(isChatHistoryEntry({ [CHAT_HISTORY_KEY]: 'settings', conversationId: 'c' })).toBe(
      false,
    );
    expect(isChatHistoryEntry({ conversationId: 'c' })).toBe(false);
  });
});
