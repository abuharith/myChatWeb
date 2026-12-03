/**
 * The call flow in a real Chromium: a second account calls in, two tabs of the
 * callee's profile show the banner, and the Calls badge follows the server's
 * ledger. These are the flows a person clicks through, so the suite covers the
 * banner, accept, decline and ring-out paths plus a badge above the feed cap.
 */
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { PrismaClient } from '@prisma/client';

// The specs seed and assert on the same cluster the API uses; the config exports
// the variable too, but workers are separate processes.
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
const callsDock = (page: Page) => dock(page).locator('button[title="Calls"]');

function uniqueTag(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function register(request: APIRequestContext, role: string): Promise<TestUser> {
  const tag = uniqueTag();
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

async function startDirect(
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
async function signIn(page: Page, user: TestUser): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Sigil or email').fill(user.username);
  await page.getByLabel('Ward phrase').fill(PASSWORD);
  await page.getByRole('button', { name: 'Open the gate' }).click();
  await expect(dock(page)).toBeVisible();
}

/** A second tab in the same browser profile: same refresh cookie, new socket. */
async function openTab(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto('/');
  await expect(dock(page)).toBeVisible();
  return page;
}

async function expectCallsBadge(
  page: Page,
  label: string,
  timeout = 20_000,
): Promise<void> {
  await expect(callsDock(page)).toHaveAttribute('aria-label', label, { timeout });
}

/** Opens the direct conversation from the list and rings the peer. */
async function callFromChat(
  page: Page,
  peerName: string,
  kind: 'voice' | 'video' = 'voice',
): Promise<void> {
  const peer = page.getByText(peerName, { exact: true });
  await expect(peer).toBeVisible();
  await peer.first().click();
  const button = kind === 'video' ? 'Start a video call' : 'Start a voice call';
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByRole('button', { name: 'Hang up' })).toBeVisible();
}

interface CallDiagnostics {
  connectionState: string;
  inboundAudioBytes: number;
  inboundVideoBytes: number;
  inboundVideoFrames: number;
  outboundAudioBytes: number;
}

/** Reads the page's live peer connection numbers (development builds only). */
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

/**
 * Proves RTP is actually flowing. A running timer only says signaling finished;
 * these numbers come from the peer connection's own stats, so a call that
 * negotiates but never carries media fails here.
 */
async function expectMediaFlowing(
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
async function expectActiveCall(page: Page): Promise<void> {
  const timer = page.getByTestId('call-timer');
  await expect(timer).toHaveText(/^\d+:\d{2}$/);
  const first = (await timer.textContent()) ?? '';
  await expect(timer).not.toHaveText(first, { timeout: 5_000 });
}

async function ringingCallId(conversationId: string): Promise<string> {
  const call = await prisma.call.findFirst({
    where: { conversationId, status: 'RINGING' },
    orderBy: { startedAt: 'desc' },
    select: { id: true },
  });
  expect(call).not.toBeNull();
  return call!.id;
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

test.describe('calls in Chromium', () => {
  test('clears a badge above the feed cap in every tab of the profile', async ({
    browser,
    request,
  }) => {
    const callee = await register(request, 'missed');
    const caller = await register(request, 'caller');
    const conversationId = await startDirect(request, caller, callee);

    // 25 misses exist, but the unread feed stops at 20 rows: a tab holding those
    // rows cannot work out the badge (25) by counting them.
    const now = Date.now();
    await prisma.notification.createMany({
      data: Array.from({ length: 25 }, (_, index) => ({
        id: `e2e.${callee.id}.${index}`,
        userId: callee.id,
        type: 'CALL_MISSED' as const,
        payload: {
          callId: `e2e-call-${callee.id}-${index}`,
          conversationId,
          kind: 'AUDIO',
          outcome: 'MISSED',
          fromUserId: caller.id,
          fromDisplayName: caller.displayName,
          fromAvatarUrl: null,
        },
        createdAt: new Date(now - index * 60_000),
      })),
    });

    const feed = await request.get('/v1/notifications', {
      headers: { Authorization: `Bearer ${callee.token}` },
    });
    const feedBody = (await feed.json()) as {
      data: { unreadCount: number; notifications: unknown[] };
    };
    expect(feedBody.data.unreadCount).toBe(25);
    expect(feedBody.data.notifications).toHaveLength(20);

    const context = await browser.newContext();
    const first = await context.newPage();
    await signIn(first, callee);
    await expectCallsBadge(first, 'Calls 25 unread');

    const second = await openTab(context);
    await expectCallsBadge(second, 'Calls 25 unread');

    await callsDock(first).click();
    await expect(first.getByText('Chamber of voices')).toBeVisible();

    // The other tab never reloads: notification:read carries the server's count,
    // so the badge clears to 0 instead of keeping a phantom remainder.
    await expectCallsBadge(first, 'Calls');
    await expectCallsBadge(second, 'Calls');
    await expect
      .poll(() => prisma.notification.count({ where: { userId: callee.id, readAt: null } }))
      .toBe(0);

    await context.close();
  });

  test('banners an incoming call in both tabs and one accept answers both', async ({
    browser,
    request,
  }) => {
    const caller = await register(request, 'ring-out');
    const callee = await register(request, 'ring-in');
    await startDirect(request, caller, callee);

    const callerContext = await browser.newContext();
    const calleeContext = await browser.newContext();
    const callerTab = await callerContext.newPage();
    await signIn(callerTab, caller);
    const calleeTabOne = await calleeContext.newPage();
    await signIn(calleeTabOne, callee);
    const calleeTabTwo = await openTab(calleeContext);

    await callFromChat(callerTab, callee.displayName);

    const bannerOne = calleeTabOne.getByRole('alertdialog');
    const bannerTwo = calleeTabTwo.getByRole('alertdialog');
    await expect(bannerOne).toBeVisible();
    await expect(bannerTwo).toBeVisible();

    await bannerOne.getByRole('button', { name: 'Accept', exact: true }).click();
    // Answering in one tab drops the stale invitation in the other.
    await expect(bannerOne).toBeHidden();
    await expect(bannerTwo).toBeHidden();

    // Both sides have to negotiate the media path, not just hide the banner:
    // the overlay shows a running clock only once the peer connection is up.
    await expectActiveCall(calleeTabOne);
    await expectActiveCall(callerTab);
    await expectMediaFlowing(calleeTabOne);
    await expectMediaFlowing(callerTab);

    // Hanging up an answered call closes our own overlay; the peer's tab is the
    // one that sees an ended screen.
    await callerTab.getByRole('button', { name: 'Hang up' }).click();
    await expect(callerTab.getByRole('button', { name: 'Hang up' })).toBeHidden();

    // An answered call is not a missed call: neither side gets a badge.
    await expectCallsBadge(calleeTabOne, 'Calls');
    await expectCallsBadge(callerTab, 'Calls');

    await callerContext.close();
    await calleeContext.close();
  });

  test('badges the caller on a decline and clears both tabs when read', async ({
    browser,
    request,
  }) => {
    const caller = await register(request, 'declined-a');
    const callee = await register(request, 'declined-b');
    await startDirect(request, caller, callee);

    const callerContext = await browser.newContext();
    const calleeContext = await browser.newContext();
    const callerTab = await callerContext.newPage();
    await signIn(callerTab, caller);
    const calleeTab = await calleeContext.newPage();
    await signIn(calleeTab, callee);

    await callFromChat(callerTab, callee.displayName);
    await expect(calleeTab.getByRole('alertdialog')).toBeVisible();

    // Scoped to the banner: a conversation row for a "declined-a" peer also
    // matches a loose "Decline" name lookup.
    await calleeTab
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Decline', exact: true })
      .click();
    await expect(calleeTab.getByRole('alertdialog')).toBeHidden();
    await expect(callerTab.getByText('Call ended')).toBeVisible();

    await expectCallsBadge(callerTab, 'Calls 1 unread');
    await expectCallsBadge(calleeTab, 'Calls');

    // Opening Calls is reading them, and the read reaches the other context too.
    await callsDock(callerTab).click();
    await expectCallsBadge(callerTab, 'Calls');
    await expectCallsBadge(calleeTab, 'Calls');

    await callerContext.close();
    await calleeContext.close();
  });

  test('rings out in both tabs, badges both, and one read clears them', async ({
    browser,
    request,
  }) => {
    const caller = await register(request, 'timeout-a');
    const callee = await register(request, 'timeout-b');
    const conversationId = await startDirect(request, caller, callee);

    const callerContext = await browser.newContext();
    const calleeContext = await browser.newContext();
    const callerTab = await callerContext.newPage();
    await signIn(callerTab, caller);
    const calleeTabOne = await calleeContext.newPage();
    await signIn(calleeTabOne, callee);
    const calleeTabTwo = await openTab(calleeContext);

    await callFromChat(callerTab, callee.displayName);
    const bannerOne = calleeTabOne.getByRole('alertdialog');
    const bannerTwo = calleeTabTwo.getByRole('alertdialog');
    await expect(bannerOne).toBeVisible();
    await expect(bannerTwo).toBeVisible();

    // Backdate the ring window rather than waiting out the 45s timeout; the API
    // sweeps expiring rings on its own timer.
    const callId = await ringingCallId(conversationId);
    await prisma.call.update({
      where: { id: callId },
      data: { ringExpiresAt: new Date(Date.now() - 1_000) },
    });

    await expect(bannerOne).toBeHidden({ timeout: 45_000 });
    await expect(bannerTwo).toBeHidden({ timeout: 45_000 });
    await expectCallsBadge(calleeTabOne, 'Calls 1 unread', 45_000);
    await expectCallsBadge(calleeTabTwo, 'Calls 1 unread', 45_000);

    await callsDock(calleeTabOne).click();
    await expectCallsBadge(calleeTabOne, 'Calls');
    await expectCallsBadge(calleeTabTwo, 'Calls');

    await callerContext.close();
    await calleeContext.close();
  });

  test('carries live audio and video frames once a video call is answered', async ({
    browser,
    request,
  }) => {
    const caller = await register(request, 'video-a');
    const callee = await register(request, 'video-b');
    await startDirect(request, caller, callee);

    const callerContext = await browser.newContext();
    const calleeContext = await browser.newContext();
    const callerTab = await callerContext.newPage();
    await signIn(callerTab, caller);
    const calleeTab = await calleeContext.newPage();
    await signIn(calleeTab, callee);

    await callFromChat(callerTab, callee.displayName, 'video');
    await calleeTab
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Accept', exact: true })
      .click();

    await expectActiveCall(callerTab);
    await expectActiveCall(calleeTab);

    // Both directions: each side has to decode the other's camera.
    await expectMediaFlowing(callerTab, 'VIDEO');
    await expectMediaFlowing(calleeTab, 'VIDEO');

    await callerTab.getByRole('button', { name: 'Hang up' }).click();
    await callerContext.close();
    await calleeContext.close();
  });
});
