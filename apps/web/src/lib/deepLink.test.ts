import { describe, expect, it } from 'vitest';
import {
  conversationFromSearch,
  conversationLinkState,
  searchWithoutConversation,
  watchConversationLink,
} from './deepLink';

// These are the rules the shell follows for a link a notification click leaves
// in the address bar. Nothing here touches the browser: the shell does the two
// calls, and this file checks what they answer.
describe('notification deep link', () => {
  it('reads the conversation a notification named', () => {
    expect(conversationFromSearch('?conversation=cmx1abc')).toBe('cmx1abc');
    expect(conversationFromSearch('?foo=1&conversation=cmx1abc&bar=2')).toBe('cmx1abc');
    // The service worker may send the whole query with a leading `?` removed.
    expect(conversationFromSearch('conversation=cmx1abc')).toBe('cmx1abc');
  });

  it('ignores a link with no conversation or an unusable one', () => {
    expect(conversationFromSearch('')).toBeNull();
    expect(conversationFromSearch('?foo=1')).toBeNull();
    expect(conversationFromSearch('?conversation=')).toBeNull();
    expect(conversationFromSearch('?conversation=%20')).toBeNull();
    // Anything that is not a plain id stays out of the address and the store.
    expect(conversationFromSearch('?conversation=../settings')).toBeNull();
    expect(conversationFromSearch('?conversation=cmx1%20abc')).toBeNull();
    expect(conversationFromSearch(`?conversation=${'a'.repeat(65)}`)).toBeNull();
  });

  it('opens a linked thread only when the list holds it', () => {
    const list = [{ id: 'cmx1abc' }, { id: 'cmx2def' }];
    expect(conversationLinkState('cmx1abc', list, false)).toBe('open');
    // A thread that is already known opens even while the list reloads.
    expect(conversationLinkState('cmx2def', list, true)).toBe('open');
  });

  it('waits for a loading list, then drops an unknown thread', () => {
    // Still loading: the thread may arrive with the rest of the list.
    expect(conversationLinkState('cmx1abc', [], true)).toBe('wait');
    expect(conversationLinkState('cmx1abc', [{ id: 'cmx2def' }], true)).toBe('wait');
    // Settled without it: stale, deleted, or someone else's thread.
    expect(conversationLinkState('cmx1abc', [], false)).toBe('missing');
    expect(conversationLinkState('cmx1abc', [{ id: 'cmx2def' }], false)).toBe('missing');
  });

  it('keeps the list when the account is not in the linked thread', () => {
    // A tiny stand-in for the chat store: the shell only reads these two fields.
    let state = { conversations: [] as Array<{ id: string }>, loadingConversations: true };
    const listeners = new Set<() => void>();
    let closes = 0;
    const stop = watchConversationLink(
      'cmx1abc',
      () => state,
      (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      () => {
        closes += 1;
      },
    );

    const settle = (next: typeof state) => {
      state = next;
      for (const listener of [...listeners]) listener();
    };

    // Still loading: nothing is given up yet.
    settle({ conversations: [], loadingConversations: true });
    expect(closes).toBe(0);
    expect(listeners.size).toBe(1);

    // The list settles without the thread: the selection is dropped once.
    settle({ conversations: [{ id: 'cmx2def' }], loadingConversations: false });
    expect(closes).toBe(1);
    expect(listeners.size).toBe(0);

    // The watch has stopped, so later traffic cannot close anything again.
    settle({ conversations: [{ id: 'cmx3ghi' }], loadingConversations: false });
    expect(closes).toBe(1);
    stop();
  });

  it('leaves a linked thread that the list does hold open', () => {
    let state = { conversations: [] as Array<{ id: string }>, loadingConversations: true };
    const listeners = new Set<() => void>();
    let closes = 0;
    const stop = watchConversationLink(
      'cmx1abc',
      () => state,
      (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      () => {
        closes += 1;
      },
    );

    state = { conversations: [{ id: 'cmx1abc' }], loadingConversations: false };
    for (const listener of [...listeners]) listener();
    expect(closes).toBe(0);
    expect(listeners.size).toBe(0);
    stop();
  });

  it('answers at once when the list has already settled', () => {
    let closes = 0;
    watchConversationLink(
      'cmx1abc',
      () => ({ conversations: [], loadingConversations: false }),
      () => () => {},
      () => {
        closes += 1;
      },
    );
    expect(closes).toBe(1);
  });

  it('drops only the deep-link parameter', () => {
    expect(searchWithoutConversation('?conversation=cmx1abc')).toBe('');
    expect(searchWithoutConversation('?conversation=cmx1abc&foo=1')).toBe('?foo=1');
    expect(searchWithoutConversation('?foo=1')).toBe('?foo=1');
    expect(searchWithoutConversation('')).toBe('');
  });
});
