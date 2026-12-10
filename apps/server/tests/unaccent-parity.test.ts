import { describe, expect, it } from 'vitest';
import fixture from './fixtures/unaccent-latin1.json';
import { EXTRA_FOLDS, KEEP_WHOLE, foldChar } from '../src/lib/search';

/**
 * The fixture holds what the Postgres unaccent dictionary does, read from a
 * database, not from this code. Postgres 19.0:
 *
 *   CREATE EXTENSION IF NOT EXISTS unaccent;
 *   SELECT c, lower(unaccent('public.unaccent', c)) FROM unnest(ARRAY[…]::text[]) AS t(c);
 *
 * `rules` covers every letter in U+00A0–U+017F, which holds every hand-written
 * entry. `extra` holds the letters outside that range that the code special-cases.
 * Regenerate it only when the dictionary changes; do not edit it to match the code.
 */
const RULES: Record<string, string> = { ...fixture.rules, ...fixture.extra };

describe('foldChar against the unaccent dictionary', () => {
  it('folds every pinned character the way the dictionary does', () => {
    const wrong = Object.entries(RULES)
      .filter(([char, fold]) => foldChar(char) !== fold)
      .map(([char, fold]) => `${char}: dictionary=${fold} code=${foldChar(char)}`);

    expect(wrong).toEqual([]);
  });

  it('pins every hand-written entry, so none falls outside the fixture', () => {
    const entries = [...Object.keys(EXTRA_FOLDS), ...KEEP_WHOLE];
    expect(entries.filter((char) => !(char in RULES))).toEqual([]);
  });
});
