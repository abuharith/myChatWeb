/**
 * Local PostgreSQL for development / CI in environments without Docker or root.
 * Uses the embedded-postgres binaries (dev dependency only — never shipped).
 *
 *   node apps/server/scripts/dev-db.mjs
 *
 * Environment: PGDATA_DIR (default /tmp/voidlink-pg), PGPORT (default 55432).
 */
import fs from 'node:fs';
import EmbeddedPostgres from 'embedded-postgres';
import { waitForDatabase } from './wait-for-db.mjs';

const databaseDir = process.env.PGDATA_DIR ?? '/tmp/voidlink-pg';
const port = Number(process.env.PGPORT ?? 55432);

const pg = new EmbeddedPostgres({
  databaseDir,
  user: 'voidlink',
  password: 'voidlink',
  port,
  persistent: true,
  autoRehydrateSymlinks: true,
  onLog: () => {},
  onError: (message) => console.error('[pg]', message),
});

// A run that was killed (SIGKILL from a test harness, for example) leaves the
// postmaster.pid and its socket behind, and pg_ctl then refuses to start on the
// "already running" cluster. Clear those only when the recorded pid is gone.
const pidFile = `${databaseDir}/postmaster.pid`;
if (fs.existsSync(pidFile)) {
  const lines = fs.readFileSync(pidFile, 'utf8').split('\n');
  const pid = Number(lines[0]);
  let alive = false;
  try {
    process.kill(pid, 0);
    alive = true;
  } catch {
    // no such process: the cluster was not shut down cleanly
  }
  // A postmaster whose parent died unreaped stays around as a zombie, which
  // still answers signal 0 but is not serving anything.
  try {
    const state = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ')[2];
    if (state === 'Z') alive = false;
  } catch {
    // /proc is not available (not Linux); trust the signal check
  }
  if (!alive) {
    const socketDir = lines[4] || '/tmp';
    const socketPort = lines[3] || String(port);
    fs.rmSync(pidFile, { force: true });
    fs.rmSync(`${socketDir}/.s.PGSQL.${socketPort}`, { force: true });
    fs.rmSync(`${socketDir}/.s.PGSQL.${socketPort}.lock`, { force: true });
  }
}

const fresh = !fs.existsSync(`${databaseDir}/PG_VERSION`);
if (fresh) {
  console.log('[pg] initialising cluster at', databaseDir);
  await pg.initialise();
}

await pg.start();

// `start()` resolves on the postmaster's "ready to accept connections" line,
// but a bare port check does not mean queries work: after a crash the cluster
// listens while it replays WAL and answers FATAL until recovery finishes. Hold
// the ready line back until a query has actually come back, so a caller that
// reads "PG_READY" (or waits for the port) has a cluster it can migrate.
await waitForDatabase({
  port,
  onWaiting: (error) =>
    console.log(
      `[pg] cluster started but is not accepting queries yet (${error.code ?? error.message})`,
    ),
});

try {
  await pg.createDatabase('voidlink');
} catch {
  // already exists
}

console.log(`PG_READY postgresql://voidlink:voidlink@127.0.0.1:${port}/voidlink`);

const shutdown = async () => {
  await pg.stop().catch(() => {});
  process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
setInterval(() => {}, 1 << 30);
