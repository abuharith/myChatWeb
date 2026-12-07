import { defineConfig, devices } from '@playwright/test';

/**
 * Real-browser call flow suite.
 *
 * It drives the actual client against a real API, database and signaling stack,
 * so Playwright starts all three: the embedded PostgreSQL, the API (after
 * applying migrations) and Vite. `npx playwright install --with-deps chromium`
 * is the only system dependency; CI installs it before running the tests.
 *
 *   npm run test:e2e -w @voidlink/web
 */
const DB_PORT = Number(process.env.PGPORT ?? 55432);
const API_PORT = Number(process.env.API_PORT ?? 4000);
const WEB_PORT = Number(process.env.WEB_PORT ?? 3000);

const DATABASE_URL =
  process.env.DATABASE_URL ??
  `postgresql://voidlink:voidlink@127.0.0.1:${DB_PORT}/voidlink`;
const WEB_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;

// The specs read and seed the database directly, so they must point at the same
// cluster the API uses.
process.env.DATABASE_URL = DATABASE_URL;

/**
 * Group calls need a LiveKit server, which the ordinary job does not run: the
 * group spec only joins a run that opts in (the CI group-call job).
 */
const LIVEKIT = Boolean(process.env.E2E_LIVEKIT);

export default defineConfig({
  testDir: './e2e',
  testIgnore: LIVEKIT ? undefined : /group-call/,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [
        ['github'],
        ['list'],
        // The HTML report is uploaded next to the traces: a trace alone is hard
        // to read without the failure, its attachments and the console log.
        ['html', { outputFolder: 'playwright-report', open: 'never' }],
      ]
    : 'list',
  use: {
    baseURL: WEB_ORIGIN,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    // Fake devices let getUserMedia answer without a physical microphone, so the
    // accept path exercises the same store and peer code a person would.
    permissions: ['microphone', 'camera'],
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        // Screen-share checks pick a source without a desktop picker; a real
        // browser asks the person, which the resilience run cannot answer.
        '--auto-select-desktop-capture-source=Entire screen',
      ],
    },
  },
  // The full Chromium build (new headless) rather than the stripped headless
  // shell: the call flow needs the real WebRTC stack, and only this build ships
  // it with the media and ICE code paths a person's browser uses.
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } },
  ],
  webServer: [
    {
      command: 'node ../server/scripts/dev-db.mjs',
      port: DB_PORT,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      // The database server is "ready" as soon as its port accepts a socket,
      // which is also true while it replays WAL after a crash: wait for a real
      // query before Prisma connects, or migration fails with "not yet
      // accepting connections" and the whole run aborts.
      command:
        'node ../server/scripts/wait-for-db.mjs && npx prisma migrate deploy --schema ../server/prisma/schema.prisma && npm run start -w @voidlink/server',
      port: API_PORT,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: {
        DATABASE_URL,
        WEB_ORIGIN,
        NODE_ENV: 'test',
        LOG_LEVEL: 'warn',
        // Group-call tests start a real LiveKit server and point the API at it;
        // without these the token route reports the feature as unconfigured.
        ...(process.env.LIVEKIT_URL
          ? {
              LIVEKIT_URL: process.env.LIVEKIT_URL,
              LIVEKIT_API_KEY: process.env.LIVEKIT_API_KEY ?? '',
              LIVEKIT_API_SECRET: process.env.LIVEKIT_API_SECRET ?? '',
            }
          : {}),
      },
    },
    {
      command: 'npm run dev -w @voidlink/web',
      port: WEB_PORT,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
  ],
});
