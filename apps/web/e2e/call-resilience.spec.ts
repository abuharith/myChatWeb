/**
 * Resilience checks: a signaling drop during a live call, and screen sharing.
 * Both call for a live peer connection, so they run in the same browser job as
 * the call flow rather than in a separate one.
 */
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import {
  callDiagnostics,
  callFromChat,
  cleanupE2eUsers,
  expectActiveCall,
  prisma,
  register,
  signIn,
  startDirect,
  type TestUser,
} from './helpers';

test.afterAll(cleanupE2eUsers);

/** Two signed-in tabs on an answered video call. */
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

  await callFromChat(callerTab, callee.displayName, 'video');
  await calleeTab
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Accept', exact: true })
    .click();

  await expectActiveCall(callerTab);
  await expectActiveCall(calleeTab);
  return { callerContext, calleeContext, caller: callerTab, callee: calleeTab };
}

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
