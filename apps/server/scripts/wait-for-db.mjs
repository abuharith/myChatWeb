/**
 * Block until the local PostgreSQL actually answers a query.
 *
 * A listening port is not enough: after an unclean shutdown the postmaster
 * binds the port and then replays WAL, answering every connection with FATAL
 * "the database system is not yet accepting connections". `prisma migrate
 * deploy` treats that as fatal, so anything that starts beside the cluster —
 * Playwright boots the API and the database as two independent servers and only
 * waits for the port — has to wait for a round trip instead.
 *
 *   node apps/server/scripts/wait-for-db.mjs
 *
 * Environment: PGPORT (default 55432), PG_READY_TIMEOUT_MS (default 120000).
 * The credentials are the cluster's own and match `dev-db.mjs`.
 */
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

const HOST = '127.0.0.1';
const USER = 'voidlink';
const PASSWORD = 'voidlink';
// `postgres` exists from the moment the cluster is initialised; the application
// database does not, so a caller may probe before it has been created.
const PROBE_DATABASE = 'postgres';

export async function waitForDatabase({ port, timeoutMs, onWaiting } = {}) {
  const target = port ?? Number(process.env.PGPORT ?? 55432);
  const deadline =
    Date.now() + (timeoutMs ?? Number(process.env.PG_READY_TIMEOUT_MS ?? 120_000));
  let announced = false;

  for (;;) {
    const client = new pg.Client({
      host: HOST,
      port: target,
      user: USER,
      password: PASSWORD,
      database: PROBE_DATABASE,
      connectionTimeoutMillis: 2_000,
    });
    try {
      await client.connect();
      await client.query('select 1');
      await client.end();
      return;
    } catch (error) {
      // A failed connect can leave the client mid-handshake; closing it must not
      // mask the reason the attempt failed.
      try {
        await client.end();
      } catch {
        // already gone
      }
      if (!announced) {
        announced = true;
        onWaiting?.(error);
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `PostgreSQL on port ${target} did not accept queries in time (last error: ${error.message})`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await waitForDatabase({
    onWaiting: (error) =>
      console.log(
        `[pg] waiting for the cluster to accept queries (${error.code ?? error.message})`,
      ),
  }).catch((error) => {
    console.error(`[pg] ${error.message}`);
    process.exitCode = 1;
  });
}
