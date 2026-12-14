import { describe, expect, it } from 'vitest';
import { conversationFromSearch, searchWithoutConversation } from './deepLink';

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

  it('drops only the deep-link parameter', () => {
    expect(searchWithoutConversation('?conversation=cmx1abc')).toBe('');
    expect(searchWithoutConversation('?conversation=cmx1abc&foo=1')).toBe('?foo=1');
    expect(searchWithoutConversation('?foo=1')).toBe('?foo=1');
    expect(searchWithoutConversation('')).toBe('');
  });
});
