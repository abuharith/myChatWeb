/**
 * The call flow in a real Chromium: a second account calls in, two tabs of the
 * callee's profile show the banner, and the Calls badge follows the server's
 * ledger. These are the flows a person clicks through, so the suite covers the
 * banner, accept, decline and ring-out paths plus a badge above the feed cap.
 */
import { expect, test } from '@playwright/test';
import {
  callFromChat,
  callsDock,
  cleanupE2eUsers,
  expectActiveCall,
  expectCallsBadge,
  expectMediaFlowing,
  openTab,
  prisma,
  register,
  ringingCallId,
  signIn,
  startDirect,
} from './helpers';

test.afterAll(cleanupE2eUsers);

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
    await expect(first.getByRole('heading', { name: 'Calls' })).toBeVisible();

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
    await callerTab.getByRole('button', { name: 'End call' }).click();
    await expect(callerTab.getByRole('button', { name: 'End call' })).toBeHidden();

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

    await callerTab.getByRole('button', { name: 'End call' }).click();
    await callerContext.close();
    await calleeContext.close();
  });
});
