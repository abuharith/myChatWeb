import { describe, expect, it } from 'vitest';
import fixture from './fixtures/unaccent-latin-phonetic.json';
import { EXTRA_FOLDS, foldChar } from '../src/lib/search';

/**
 * The fixture holds what the Postgres unaccent dictionary does, read from a
 * database, not from this code. Postgres 19.0:
 *
 *   CREATE EXTENSION IF NOT EXISTS unaccent;
 *   SELECT c, lower(unaccent('public.unaccent', c)) FROM unnest(ARRAY[…]::text[]) AS t(c);
 *
 * `rules` covers every letter in U+00A0–U+017F, U+0180–U+024F, U+0250–U+02AF,
 * U+1D00–U+1DBF and U+1E00–U+1EFF, which hold every entry of the fold table.
 * `extra` holds the letters between the ranges that the table special-cases.
 * Both files come from scripts/gen-unaccent-folds.mjs. Regenerate them only when
 * the dictionary changes; do not edit them to match the code.
 */
const RULES: Record<string, string> = { ...fixture.rules, ...fixture.extra };

describe('foldChar against the unaccent dictionary', () => {
  it('folds every pinned character the way the dictionary does', () => {
    const wrong = Object.entries(RULES)
      .filter(([char, fold]) => foldChar(char) !== fold)
      .map(([char, fold]) => `${char}: dictionary=${fold} code=${foldChar(char)}`);

    expect(wrong).toEqual([]);
  });

  it('pins every entry of the fold table, so none falls outside the fixture', () => {
    expect(Object.keys(EXTRA_FOLDS).filter((char) => !(char in RULES))).toEqual([]);
  });
});
