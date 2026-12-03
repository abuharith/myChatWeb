/**
 * Resilience checks that are too slow or too environment sensitive for the
 * ordinary CI suite: a signaling drop during a live call, and screen sharing.
 *
 * Run with `E2E_RESILIENCE=1 npx playwright test` (the nightly workflow does).
 * The main suite ignores this file unless that variable is set.
 */
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL ??= 'postgresql://voidlink:voidlink@127.0.0.1:55432/voidlink';

const PASSWORD = 'voidlink-e2e-pass';
const prisma = new PrismaClient();

interface TestUser {
  id: string;
  username: string;
  displayName: string;
  token: string;
}

const dock = (page: Page) => page.getByRole('navigation', { name: 'Primary' });

async function register(request: APIRequestContext, role: string): Promise<TestUser> {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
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

async function startDirect(
  request: APIRequestContext,
  caller: TestUser,
  callee: TestUser,
): Promise<void> {
  const response = await request.post('/v1/conversations', {
    headers: { Authorization: `Bearer ${caller.token}` },
    data: { type: 'DIRECT', participantId: callee.id },
  });
  expect(response.status(), await response.text()).toBe(201);
}

async function signIn(page: Page, user: TestUser): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Sigil or email').fill(user.username);
  await page.getByLabel('Ward phrase').fill(PASSWORD);
  await page.getByRole('button', { name: 'Open the gate' }).click();
  await expect(dock(page)).toBeVisible();
}

async function callFromChat(page: Page, peerName: string): Promise<void> {
  const peer = page.getByText(peerName, { exact: true });
  await expect(peer).toBeVisible();
  await peer.first().click();
  await page.getByRole('button', { name: 'Start a video call' }).click();
  await expect(page.getByRole('button', { name: 'Hang up' })).toBeVisible();
}

async function expectActiveCall(page: Page): Promise<void> {
  const timer = page.getByTestId('call-timer');
  await expect(timer).toHaveText(/^\d+:\d{2}$/);
  const first = (await timer.textContent()) ?? '';
  await expect(timer).not.toHaveText(first, { timeout: 5_000 });
}

interface CallDiagnostics {
  connectionState: string;
  inboundVideoFrames: number;
}

async function callDiagnostics(page: Page): Promise<CallDiagnostics | null> {
  return page.evaluate(async () => {
    const read = (
      globalThis as unknown as {
        __voidlinkCallDiagnostics?: () => Promise<CallDiagnostics | null>;
      }
    ).__voidlinkCallDiagnostics;
    return read ? await read() : null;
  });
}

async function connectedPair(
  browser: Browser,
  request: APIRequestContext,
  role: string,
): Promise<{
  callerContext: BrowserContext;
  calleeContext: BrowserContext;
  caller: Page;
  callee: Page;
}> {
  const caller = await register(request, `${role}-a`);
  const callee = await register(request, `${role}-b`);
  await startDirect(request, caller, callee);

  const callerContext = await browser.newContext();
  const calleeContext = await browser.newContext();
  const callerTab = await callerContext.newPage();
  await signIn(callerTab, caller);
  const calleeTab = await calleeContext.newPage();
  await signIn(calleeTab, callee);

  await callFromChat(callerTab, callee.displayName);
  await calleeTab
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Accept', exact: true })
    .click();

  await expectActiveCall(callerTab);
  await expectActiveCall(calleeTab);
  return { callerContext, calleeContext, caller: callerTab, callee: calleeTab };
}

test.afterAll(async () => {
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
});

test.describe('call resilience', () => {
  test('keeps the call alive when the signaling socket drops', async ({
    browser,
    request,
  }) => {
    const { callerContext, calleeContext, caller, callee } = await connectedPair(
      browser,
      request,
      'resilient',
    );

    // A network blip on the caller's side: HTTP and the signaling socket go away,
    // the media path does not. The call must not end over a few seconds offline.
    await callerContext.setOffline(true);
    await caller.waitForTimeout(3_000);
    await callerContext.setOffline(false);

    await expect(caller.getByText('Call ended')).toHaveCount(0);
    await expectActiveCall(caller);
    await expectActiveCall(callee);

    await caller.getByRole('button', { name: 'Hang up' }).click();
    await callerContext.close();
    await calleeContext.close();
  });

  test('publishes a screen share and restores the camera', async ({ browser, request }) => {
    const { callerContext, calleeContext, caller, callee } = await connectedPair(
      browser,
      request,
      'screen',
    );

    await expect
      .poll(async () => (await callDiagnostics(callee))?.inboundVideoFrames ?? 0, {
        timeout: 25_000,
      })
      .toBeGreaterThan(0);

    const share = caller.getByTestId('screen-share-toggle');
    await expect(share).toHaveAttribute('aria-label', 'Share screen');
    await share.click();
    await expect(share).toHaveAttribute('aria-label', 'Stop sharing screen');

    // The remote peer keeps decoding video while the display capture replaces the
    // camera frame, so the picture does not fall back to the avatar.
    await expect
      .poll(async () => (await callDiagnostics(callee))?.inboundVideoFrames ?? 0, {
        timeout: 25_000,
      })
      .toBeGreaterThan(0);

    await share.click();
    await expect(share).toHaveAttribute('aria-label', 'Share screen');

    await caller.getByRole('button', { name: 'Hang up' }).click();
    await callerContext.close();
    await calleeContext.close();
  });
});
