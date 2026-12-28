/**
 * Shared plumbing for the browser call suite: accounts created through the real
 * API, sign-in through the real form, and the peer connection numbers the call
 * assertions read. The specs differ in the flow they walk, not in how they get
 * two signed-in tabs onto a call.
 */
import {
  expect,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../server/src/generated/prisma/client';

// The specs seed and assert on the same cluster the API uses; the config exports
// the variable too, but workers are separate processes.
process.env.DATABASE_URL ??= 'postgresql://voidlink:voidlink@127.0.0.1:55432/voidlink';

export const PASSWORD = 'voidlink-e2e-pass';
export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

/**
 * The Argon2id digest of PASSWORD, with the same cost the server uses.
 *
 * Accounts can therefore be created straight in the database. Registering over
 * HTTP is per-IP rate-limited (ten a minute), so a suite that registers two
 * accounts per test cannot be rerun without waiting for the window to pass.
 */
const PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$RhKYPKdWqwWQZg60tHDbvA$n3f5Wc39xUEfG/A5Agkw+w/tcgfPnWlzqK6zU7nubKY';

export interface TestUser {
  id: string;
  username: string;
  displayName: string;
  token: string;
}

export const dock = (page: Page) => page.getByRole('navigation', { name: 'Primary' });
export const callsDock = (page: Page) => dock(page).locator('button[title="Calls"]');

export async function register(
  request: APIRequestContext,
  role: string,
): Promise<TestUser> {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // Sigils are letters, numbers and underscores only, so a role like
  // "ring-out" is folded before it goes into the name.
  const username = `e2e_${role.replace(/[^a-z0-9]/gi, '_')}_${tag}`;
  const displayName = `E2E ${role} ${tag}`;
  const response = await request.post('/v1/auth/register', {
    data: { username, displayName, email: `${username}@voidlink.test`, password: PASSWORD },
  });
  expect(response.status(), await response.text()).toBe(201);
  const body = (await response.json()) as {
    data: { user: { id: string }; accessToken: string };
  };
  return { id: body.data.user.id, username, displayName, token: body.data.accessToken };
}

/**
 * An account written straight into the database, then signed in through the
 * real login route (unlimited while the API runs as a test server) so the token
 * and refresh cookie are the ones a person gets.
 */
export async function seedUser(
  request: APIRequestContext,
  role: string,
): Promise<TestUser> {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const username = `e2e_${role.replace(/[^a-z0-9]/gi, '_')}_${tag}`;
  const displayName = `E2E ${role} ${tag}`;

  await prisma.user.create({
    data: {
      username,
      displayName,
      email: `${username}@voidlink.test`,
      passwordHash: PASSWORD_HASH,
      settings: { create: {} },
    },
  });

  const response = await request.post('/v1/auth/login', {
    data: { identifier: username, password: PASSWORD },
  });
  expect(response.status(), await response.text()).toBe(200);
  const body = (await response.json()) as {
    data: { user: { id: string }; accessToken: string };
  };
  return { id: body.data.user.id, username, displayName, token: body.data.accessToken };
}

/**
 * A long thread seeded in one statement, so a spec need not send 200 messages.
 * Passing several senders alternates them, which is what gives a group thread
 * its per-message author names.
 */
export async function seedThread(
  conversationId: string,
  senders: string | string[],
  total = 200,
): Promise<void> {
  const ids = Array.isArray(senders) ? senders : [senders];
  const base = Date.now() - total * 60_000;
  await prisma.message.createMany({
    data: Array.from({ length: total }, (_, index) => ({
      conversationId,
      senderId: ids[index % ids.length]!,
      clientId: `e2e-history-${conversationId.slice(-6)}-${index + 1}`,
      body: `history line ${index + 1}`,
      createdAt: new Date(base + index * 60_000),
    })),
  });
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { lastMessageAt: new Date(base + total * 60_000) },
  });
}

export async function startGroup(
  request: APIRequestContext,
  owner: TestUser,
  members: TestUser[],
  title = 'E2E long thread',
): Promise<string> {
  const response = await request.post('/v1/conversations', {
    headers: { Authorization: `Bearer ${owner.token}` },
    data: { type: 'GROUP', title, memberIds: members.map((member) => member.id) },
  });
  expect(response.status(), await response.text()).toBe(201);
  const body = (await response.json()) as { data: { conversation: { id: string } } };
  return body.data.conversation.id;
}

export async function startDirect(
  request: APIRequestContext,
  caller: TestUser,
  callee: TestUser,
): Promise<string> {
  const response = await request.post('/v1/conversations', {
    headers: { Authorization: `Bearer ${caller.token}` },
    data: { type: 'DIRECT', participantId: callee.id },
  });
  expect(response.status(), await response.text()).toBe(201);
  const body = (await response.json()) as { data: { conversation: { id: string } } };
  return body.data.conversation.id;
}

/** Signs in through the real form, so the session is created like a person's. */
export async function signIn(page: Page, user: TestUser): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Username or email').fill(user.username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(dock(page)).toBeVisible();
}

/** A second tab in the same browser profile: same refresh cookie, new socket. */
export async function openTab(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto('/');
  await expect(dock(page)).toBeVisible();
  return page;
}

export async function expectCallsBadge(
  page: Page,
  label: string,
  timeout = 20_000,
): Promise<void> {
  await expect(callsDock(page)).toHaveAttribute('aria-label', label, { timeout });
}

/**
 * The first call in a browser shows a short explainer with a "Start call"
 * button; later calls on the same browser start at once.
 */
export async function confirmFirstCall(page: Page): Promise<void> {
  const confirm = page.getByRole('button', { name: 'Start call' });
  try {
    await confirm.waitFor({ state: 'visible', timeout: 2000 });
    await confirm.click();
  } catch {
    // Not the first call on this browser: no explainer appeared.
  }
}

/** Opens the direct conversation from the list and rings the peer. */
export async function callFromChat(
  page: Page,
  peerName: string,
  kind: 'voice' | 'video' = 'voice',
): Promise<void> {
  const peer = page.getByText(peerName, { exact: true });
  await expect(peer).toBeVisible();
  await peer.first().click();
  const button = kind === 'video' ? 'Start a video call' : 'Start a voice call';
  await page.getByRole('button', { name: button }).click();
  await confirmFirstCall(page);
  await expect(page.getByRole('button', { name: 'End call' })).toBeVisible();
}

export interface CallDiagnostics {
  connectionState: string;
  inboundAudioBytes: number;
  inboundVideoBytes: number;
  inboundVideoFrames: number;
  outboundAudioBytes: number;
}

/** Reads the page's live peer connection numbers (development builds only). */
export async function callDiagnostics(page: Page): Promise<CallDiagnostics | null> {
  return page.evaluate(async () => {
    const read = (
      globalThis as unknown as {
        __voidlinkCallDiagnostics?: () => Promise<CallDiagnostics | null>;
      }
    ).__voidlinkCallDiagnostics;
    return read ? await read() : null;
  });
}

/**
 * Proves RTP is actually flowing. A running timer only says signaling finished;
 * these numbers come from the peer connection's own stats, so a call that
 * negotiates but never carries media fails here.
 */
export async function expectMediaFlowing(
  page: Page,
  kind: 'AUDIO' | 'VIDEO' = 'AUDIO',
): Promise<void> {
  await expect
    .poll(async () => (await callDiagnostics(page))?.connectionState ?? 'none', {
      timeout: 25_000,
    })
    .toBe('connected');
  await expect
    .poll(async () => (await callDiagnostics(page))?.inboundAudioBytes ?? 0, {
      timeout: 25_000,
    })
    .toBeGreaterThan(0);
  if (kind === 'VIDEO') {
    await expect
      .poll(async () => (await callDiagnostics(page))?.inboundVideoFrames ?? 0, {
        timeout: 25_000,
      })
      .toBeGreaterThan(0);
  }
}

/**
 * Waits for the call to leave the signaling phase and checks the timer is
 * running. "Connecting…" is shown until the peer connection reports connected
 * and the overlay switches to the elapsed clock; a second tick proves the clock
 * is live rather than frozen at 0:00.
 */
export async function expectActiveCall(page: Page): Promise<void> {
  const timer = page.getByTestId('call-timer');
  await expect(timer).toHaveText(/^\d+:\d{2}$/);
  const first = (await timer.textContent()) ?? '';
  await expect(timer).not.toHaveText(first, { timeout: 5_000 });
}

export async function ringingCallId(conversationId: string): Promise<string> {
  const call = await prisma.call.findFirst({
    where: { conversationId, status: 'RINGING' },
    orderBy: { startedAt: 'desc' },
    select: { id: true },
  });
  expect(call).not.toBeNull();
  return call!.id;
}

/** `test.afterAll` hook body: removes every account the suite created. */
export async function cleanupE2eUsers(): Promise<void> {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: 'e2e_' } },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  if (ids.length > 0) {
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
    await prisma.conversation.deleteMany({
      where: { participants: { some: { userId: { in: ids } } } },
    });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.$disconnect();
}
