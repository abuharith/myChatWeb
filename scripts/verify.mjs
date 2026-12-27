#!/usr/bin/env node
/**
 * One-command verification: runs the same checks as .github/workflows/ci.yml
 * (typechecks, server tests, media verification, web build) against the local
 * embedded PostgreSQL from apps/server/scripts/dev-db.mjs.
 *
 *   npm run verify
 *
 * If something is already listening on the database port (e.g. an earlier
 * `npm run db:local -w @voidlink/server`) it is reused; otherwise an embedded
 * PostgreSQL is started for the run and stopped again afterwards.
 *
 * Environment: PGPORT (default 55432), DATABASE_URL (defaults to that port).
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import process from 'node:process';
import { waitForDatabase } from '../apps/server/scripts/wait-for-db.mjs';

const PORT = Number(process.env.PGPORT ?? 55432);
const DATABASE_URL =
  process.env.DATABASE_URL ?? `postgresql://voidlink:voidlink@127.0.0.1:${PORT}/voidlink`;
const env = { ...process.env, DATABASE_URL };

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const steps = [
  ['Generate Prisma client', npx, ['prisma', 'generate', '--schema', 'apps/server/prisma/schema.prisma']],
  ['Apply migrations', npx, ['prisma', 'migrate', 'deploy', '--schema', 'apps/server/prisma/schema.prisma']],
  // A Postgres upgrade can change the unaccent dictionary under a committed
  // fold table; this fails instead of letting snippets drift.
  ['Fold table matches the dictionary', npm, ['run', 'db:check-folds', '-w', '@voidlink/server']],
  ['Typecheck shared', npm, ['run', 'typecheck', '-w', '@voidlink/shared']],
  ['Typecheck server', npm, ['run', 'typecheck', '-w', '@voidlink/server']],
  ['Typecheck web', npm, ['run', 'typecheck', '-w', '@voidlink/web']],
  ['Hosted files have no dev defaults', process.execPath, ['scripts/check-prod-defaults.mjs']],
  ['Shell script syntax', 'bash', ['-c', 'for f in scripts/*.sh; do bash -n "$f" || exit 1; done']],
  ['Ops script tests', process.execPath, ['--test', 'scripts/ops.test.mjs']],
  ['Server tests', npm, ['test', '-w', '@voidlink/server']],
  ['Web tests', npm, ['test', '-w', '@voidlink/web']],
  ['Media verification', npm, ['run', 'media:verify', '-w', '@voidlink/server']],
  ['Web build', npm, ['run', 'build', '-w', '@voidlink/web']],
];

// Answers "is a cluster already running here?", not "is it ready?". A port can
// be bound while the postmaster is still replaying WAL after a crash, so every
// path that goes on to use the database must also wait for real queries.
function isListening(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(500);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function reportWaiting(error) {
  console.log(
    `[verify] waiting for the database to accept queries (${error.code ?? error.message})`,
  );
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: 'inherit', shell: false });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} failed (${signal ?? `exit ${code}`})`));
    });
  });
}

async function startPostgres() {
  const child = spawn(process.execPath, ['apps/server/scripts/dev-db.mjs'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => process.stdout.write(chunk));
  child.stderr.on('data', (chunk) => process.stderr.write(chunk));

  const ready = waitForDatabase({
    port: PORT,
    timeoutMs: 120_000,
    onWaiting: reportWaiting,
  });
  const failed = new Promise((_, reject) => {
    child.once('exit', (code) =>
      reject(new Error(`embedded PostgreSQL exited with code ${code}`)),
    );
  });
  // Only one of the two settles first; keep the other from becoming an
  // unhandled rejection when it loses.
  ready.catch(() => {});
  failed.catch(() => {});
  try {
    await Promise.race([ready, failed]);
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
  return child;
}

function stopPostgres(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  // The server logs benign "terminating connection" errors while shutting down.
  child.stdout?.removeAllListeners('data');
  child.stderr?.removeAllListeners('data');
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 10_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

async function main() {
  let started = null;
  const results = [];

  try {
    if (await isListening(PORT)) {
      console.log(`[verify] reusing PostgreSQL on port ${PORT}`);
      await waitForDatabase({ port: PORT, onWaiting: reportWaiting });
    } else {
      console.log(`[verify] starting embedded PostgreSQL on port ${PORT}`);
      started = await startPostgres();
    }
    console.log(`[verify] database ${DATABASE_URL}\n`);

    for (const [name, command, args] of steps) {
      const began = Date.now();
      console.log(`\n[verify] ▶ ${name}`);
      await run(command, args);
      const seconds = ((Date.now() - began) / 1000).toFixed(1);
      results.push([name, seconds]);
      console.log(`[verify] ✓ ${name} (${seconds}s)`);
    }
  } catch (error) {
    console.error(`\n[verify] ✗ ${error.message}`);
    for (const [name, seconds] of results) console.log(`[verify]   ✓ ${name} (${seconds}s)`);
    return 1;
  } finally {
    await stopPostgres(started);
  }

  console.log('\n[verify] all checks passed');
  for (const [name, seconds] of results) console.log(`[verify]   ✓ ${name} (${seconds}s)`);
  return 0;
}

process.exitCode = await main();
