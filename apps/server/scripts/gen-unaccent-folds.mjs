/**
 * Regenerates the JS fold table and its parity fixture from the database's
 * unaccent dictionary, so a snippet marks exactly the words SQL matched:
 *
 *   DATABASE_URL=... node apps/server/scripts/gen-unaccent-folds.mjs
 *
 * Writes src/lib/unaccent-folds.ts and tests/fixtures/unaccent-latin-phonetic.json.
 * Run tests/unaccent-parity.test.ts after it. Do not hand-edit either file.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { format, resolveConfig } from 'prettier';

/** Blocks the fixture pins: Latin-1, Extended-A/B, IPA, phonetics, Additional. */
const RANGES = [
  [0x00a0, 0x017f],
  [0x0180, 0x024f],
  [0x0250, 0x02af],
  [0x1d00, 0x1dbf],
  [0x1e00, 0x1eff],
];
/** Case pairs whose block sits between the pinned ranges. */
const EXTRA = ['Ǣ', 'ǣ', 'Ǯ', 'ǯ', 'Ǽ', 'ǽ', 'Ǿ', 'ǿ'];
const LETTER = /^\p{L}$/u;

const tablePath = fileURLToPath(new URL('../src/lib/unaccent-folds.ts', import.meta.url));
const fixturePath = fileURLToPath(
  new URL('../tests/fixtures/unaccent-latin-phonetic.json', import.meta.url),
);

/** What plain NFD already does, so the table only holds real differences. */
const plain = (char) => char.normalize('NFD').replace(/\p{M}+/gu, '');

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const client = new Client({ connectionString });
await client.connect();

const fold = async (chars) => {
  const { rows } = await client.query(
    `SELECT c, lower(unaccent('public.unaccent', c)) AS fold
       FROM unnest($1::text[]) WITH ORDINALITY AS t(c, i)
      ORDER BY i`,
    [chars],
  );
  return rows;
};

try {
  await client.query('CREATE EXTENSION IF NOT EXISTS unaccent');

  const letters = [];
  for (const [from, to] of RANGES) {
    for (let code = from; code <= to; code += 1) {
      const char = String.fromCodePoint(code);
      if (LETTER.test(char)) letters.push(char);
    }
  }

  const { rows: versionRows } = await client.query('SELECT version() AS version');
  const postgres = versionRows[0].version.split(' on ')[0];

  const rules = {};
  for (const row of await fold(letters)) rules[row.c] = row.fold;

  const extra = {};
  for (const row of await fold(EXTRA)) extra[row.c] = row.fold;

  // Keys are the characters themselves, so an uppercase letter whose dictionary
  // fold differs from its lowercase form keeps the dictionary's answer.
  const folds = new Map();
  for (const [char, value] of [...Object.entries(rules), ...Object.entries(extra)]) {
    if (value === plain(char) && value === plain(char.toLowerCase())) continue;
    folds.set(char, value);
  }
  const sorted = [...folds].sort(([a], [b]) => a.codePointAt(0) - b.codePointAt(0));

  const lines = sorted.map(
    ([char, value]) => `  ${JSON.stringify(char)}: ${JSON.stringify(value)},`,
  );
  const source = `/**
 * What PostgreSQL's unaccent dictionary folds each letter to, for the letters
 * where that differs from plain NFD. Generated from the database, not from this
 * code, so a snippet marks exactly the words SQL matched:
 *
 *   CREATE EXTENSION IF NOT EXISTS unaccent;
 *   SELECT lower(unaccent('public.unaccent', c)) FROM unnest(ARRAY[…]::text[]) AS t(c);
 *
 * Regenerate with scripts/gen-unaccent-folds.mjs. tests/unaccent-parity.test.ts
 * fails when this table and the fixture disagree.
 * Keys are the characters themselves; the rest fold through \`toLowerCase()\` and NFD.
 */
export const EXTRA_FOLDS: Record<string, string> = {
${lines.join('\n')}
};
`;
  writeFileSync(
    tablePath,
    await format(source, { ...(await resolveConfig(tablePath)), filepath: tablePath }),
  );

  const fixture = `${JSON.stringify(
    {
      postgres,
      ranges: [
        'U+00A0-U+017F',
        'U+0180-U+024F',
        'U+0250-U+02AF',
        'U+1D00-U+1DBF',
        'U+1E00-U+1EFF',
      ],
      rules,
      extra,
    },
    null,
    2,
  )}\n`;
  writeFileSync(
    fixturePath,
    await format(fixture, { ...(await resolveConfig(fixturePath)), filepath: fixturePath }),
  );

  console.log(
    `${postgres}: ${Object.keys(rules).length} letters, ${sorted.length} fold entries`,
  );
} finally {
  await client.end();
}
