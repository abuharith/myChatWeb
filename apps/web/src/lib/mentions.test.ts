import { describe, expect, it } from 'vitest';
import type { UserSummaryDTO } from '@voidlink/shared';
import { matchMentionPeople, mentionQueryAt, splitMentions } from './mentions';

function person(username: string, displayName = username): UserSummaryDTO {
  return {
    id: `id-${username}`,
    username,
    displayName,
    avatarUrl: null,
    presence: 'OFFLINE',
    lastSeenAt: null,
  };
}

describe('mention helpers', () => {
  it('marks only real mentions in a body', () => {
    const parts = splitMentions('hey @rune_kael, mail me@voidlink.app and @ab too');

    expect(parts).toEqual([
      { text: 'hey ', mention: false },
      { text: '@rune_kael', mention: true },
      // The e-mail stays plain, and `@ab` is too short to be a username.
      { text: ', mail me@voidlink.app and @ab too', mention: false },
    ]);
    expect(splitMentions('no mentions here')).toEqual([
      { text: 'no mentions here', mention: false },
    ]);
  });

  it('finds the mention being typed at the caret', () => {
    expect(mentionQueryAt('say @ru', 7)).toEqual({ start: 4, end: 7, query: 'ru' });
    expect(mentionQueryAt('@r', 2)).toEqual({ start: 0, end: 2, query: 'r' });
    // An e-mail is not a mention, and a space closes the picker.
    expect(mentionQueryAt('me@voidlink', 11)).toBeNull();
    expect(mentionQueryAt('say @rune now', 13)).toBeNull();
  });

  it('offers people by username first, then display name', () => {
    const people = [
      person('sable', 'Sable Vorn'),
      person('rune_kael', 'Rune'),
      person('runecaster', 'Ashka'),
    ];

    // Same rank, so the display name breaks the tie.
    expect(matchMentionPeople(people, 'run').map((row) => row.username)).toEqual([
      'runecaster',
      'rune_kael',
    ]);
    // A display name match still finds the person.
    expect(matchMentionPeople(people, 'vorn').map((row) => row.username)).toEqual([
      'sable',
    ]);
    expect(matchMentionPeople(people, 'zzz')).toEqual([]);
    expect(matchMentionPeople(people, '')).toHaveLength(3);
  });
});
