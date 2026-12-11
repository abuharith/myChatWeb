/**
 * Fails when the committed fold table or parity fixture no longer matches what
 * the database's unaccent dictionary produces, so a dictionary change (a
 * Postgres upgrade, a modified extension) cannot drift unnoticed.
 *
 *   DATABASE_URL=... node apps/server/scripts/check-unaccent-folds.mjs
 *
 * Runs the generator, compares the bytes it writes with the ones on disk, and
 * puts the previous bytes back, so the check leaves the working tree unchanged.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const generator = fileURLToPath(new URL('./gen-unaccent-folds.mjs', import.meta.url));
const files = [
  fileURLToPath(new URL('../src/lib/unaccent-folds.ts', import.meta.url)),
  fileURLToPath(new URL('../tests/fixtures/unaccent-latin-phonetic.json', import.meta.url)),
];

const committed = new Map(files.map((file) => [file, readFileSync(file)]));

const run = spawnSync(process.execPath, [generator], {
  stdio: 'inherit',
  env: process.env,
});
if (run.status !== 0) {
  console.error(
    'FAIL  the generator did not run; the fold check needs a database with unaccent',
  );
  process.exit(1);
}

const changed = files.filter((file) => !readFileSync(file).equals(committed.get(file)));
for (const file of changed) writeFileSync(file, committed.get(file));

if (changed.length > 0) {
  console.error('FAIL  the committed fold data no longer matches the dictionary:');
  for (const file of changed) console.error(`  ${file}`);
  console.error('Run `npm run db:gen-folds -w @voidlink/server` and commit the result.');
  process.exit(1);
}

console.log('PASS  the fold table and fixture match the dictionary');
