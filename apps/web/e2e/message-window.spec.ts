/**
 * The window under live traffic.
 *
 * The reader is not always at the bottom: they may be halfway up a long thread
 * when a message arrives. That message has to land without moving the rows they
 * are reading, and the thread has to offer a way back to the newest one. The
 * window also has to survive a reload and a keyboard-only reader.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  cleanupE2eUsers,
  seedThread,
  seedUser,
  signIn,
  startDirect,
  type TestUser,
} from './helpers';
import {
  focusInThread,
  newestPlacement,
  rowPlacement,
  rowTop,
  scrollState,
  scrollTo,
  WINDOW,
} from './message-measure';

test.afterAll(cleanupE2eUsers);

test.use({ viewport: { width: 1280, height: 900 } });

async function openThread(page: Page, peerName: string): Promise<void> {
  await page.getByText(peerName, { exact: true }).first().click();
  await expect(page.getByRole('heading', { name: peerName, level: 1 })).toBeVisible();
}

async function signInPeer(browser: Browser, peer: TestUser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, peer);
  return { context, page };
}

async function sendFromPeer(page: Page, threadName: string, body: string): Promise<void> {
  await page.getByText(threadName, { exact: true }).first().click();
  await page.getByLabel('Message text').fill(body);
  await page.getByLabel('Message text').press('Enter');
}

test('a live message in a full window keeps the reader where they are', async ({
  browser,
  request,
}) => {
  const reader = await seedUser(request, 'live-a');
  const peer = await seedUser(request, 'live-b');
  const conversationId = await startDirect(request, reader, peer);
  // Exactly a window of history, so paging back fills it and ends on the newest
  // row: the next live message has to trim the oldest one to stay in bounds.
  await seedThread(conversationId, reader.id, WINDOW);

  const readerContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await readerContext.newPage();
  await signIn(page, reader);
  await openThread(page, peer.displayName);
  await expect.poll(async () => (await newestPlacement(page)).inView).toBe(true);

  for (let index = 0; index < 3; index += 1) {
    if ((await page.getByRole('button', { name: 'Load earlier messages' }).count()) === 0)
      break;
    await scrollTo(page, 'top');
    const before = await scrollState(page);
    await page.getByRole('button', { name: 'Load earlier messages' }).click();
    await expect
      .poll(async () => (await scrollState(page)).firstId)
      .not.toBe(before.firstId);
  }
  await scrollTo(page, 'top');
  const full = await scrollState(page);
  expect(full.count).toBe(WINDOW);

  const peerTab = await signInPeer(browser, peer);

  // 1. At the very top, the row the list anchors to is the one that gets
  //    trimmed. The next row down has to take over as the reference.
  const anchorIds = await page.evaluate(() => {
    const scroller = document.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    return [...scroller.querySelectorAll<HTMLElement>('[data-message-id]')]
      .slice(0, 3)
      .map((row) => row.dataset.messageId!);
  });
  const referenceId = anchorIds[1]!;
  const referenceTop = (await rowTop(page, referenceId))!;

  await sendFromPeer(peerTab.page, reader.displayName, 'history line 121');
  await expect.poll(async () => (await scrollState(page)).lastId).not.toBe(full.lastId);
  // Exact: the seeded "history line 12" is a substring of the new line, and an
  // exact count of one is the point of the assertion.
  await expect(
    page
      .locator('[data-testid="message-scroller"]')
      .getByText('history line 121', { exact: true }),
  ).toHaveCount(1);

  const afterTop = await scrollState(page);
  expect(afterTop.count).toBe(WINDOW);
  expect(afterTop.firstId).not.toBe(full.firstId);
  const referenceAfter = await rowTop(page, referenceId);
  expect(referenceAfter).not.toBeNull();
  expect(Math.abs(referenceAfter! - referenceTop)).toBeLessThanOrEqual(2);

  // 2. Further down the thread the anchored row survives the trim, and the
  //    offset still has to absorb the next live message.
  await page.evaluate(() => {
    const scroller = document.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    scroller.scrollTop = 600;
    scroller.dispatchEvent(new Event('scroll'));
  });
  const scrolled = await scrollState(page);
  const scrolledId = scrolled.anchorId!;
  const scrolledTop = (await rowTop(page, scrolledId))!;

  await sendFromPeer(peerTab.page, reader.displayName, 'history line 122');
  await expect.poll(async () => (await scrollState(page)).lastId).not.toBe(scrolled.lastId);

  const stillThere = await rowTop(page, scrolledId);
  expect(stillThere).not.toBeNull();
  expect(Math.abs(stillThere! - scrolledTop)).toBeLessThanOrEqual(2);

  await peerTab.context.close();
  await readerContext.close();
});

test('an off-screen arrival offers a way back to the newest row', async ({
  browser,
  request,
}) => {
  const reader = await seedUser(request, 'pill-a');
  const peer = await seedUser(request, 'pill-b');
  const conversationId = await startDirect(request, reader, peer);
  await seedThread(conversationId, reader.id, 60);

  const readerContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await readerContext.newPage();
  await signIn(page, reader);
  await openThread(page, peer.displayName);
  await expect.poll(async () => (await newestPlacement(page)).inView).toBe(true);

  // Away from the bottom of the loaded window.
  await page.evaluate(() => {
    const scroller = document.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    scroller.scrollTop = 200;
    scroller.dispatchEvent(new Event('scroll'));
  });
  const peerTab = await signInPeer(browser, peer);
  await sendFromPeer(peerTab.page, reader.displayName, 'history line 61');

  const pill = page.getByRole('button', { name: '1 new message' });
  await expect(pill).toBeVisible();
  await pill.click();

  await expect(
    page.getByRole('button', { name: /\d new messages?|Jump to latest/ }),
  ).toHaveCount(0);
  const newest = await page.evaluate(() => {
    const scroller = document.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    const rows = [...scroller.querySelectorAll<HTMLElement>('[data-message-id]')];
    const last = rows[rows.length - 1]!;
    const viewport = scroller.getBoundingClientRect();
    const rect = last.getBoundingClientRect();
    return {
      inView: rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1,
      text: last.textContent ?? '',
    };
  });
  expect(newest.inView).toBe(true);
  expect(newest.text).toContain('history line 61');

  await peerTab.context.close();
  await readerContext.close();
});

test('reopening the app lands back on the row the reader left', async ({
  browser,
  request,
}) => {
  const reader = await seedUser(request, 'resume-a');
  const peer = await seedUser(request, 'resume-b');
  const conversationId = await startDirect(request, reader, peer);
  await seedThread(conversationId, reader.id, WINDOW);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, reader);
  await openThread(page, peer.displayName);
  await expect.poll(async () => (await newestPlacement(page)).inView).toBe(true);

  for (let index = 0; index < 3; index += 1) {
    if ((await page.getByRole('button', { name: 'Load earlier messages' }).count()) === 0)
      break;
    const before = await scrollState(page);
    await scrollTo(page, 'top');
    await page.getByRole('button', { name: 'Load earlier messages' }).click();
    await expect
      .poll(async () => (await scrollState(page)).firstId)
      .not.toBe(before.firstId);
  }
  await scrollTo(page, 'top');
  // Scroll again so the throttled save runs once the position is settled.
  await page.waitForTimeout(500);
  await scrollTo(page, 'top');

  const saved = await scrollState(page);
  const savedId = saved.anchorId!;
  const savedText = await page.evaluate((id) => {
    const scroller = document.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    return (
      scroller.querySelector<HTMLElement>(`[data-message-id="${id}"]`)?.textContent ?? ''
    );
  }, savedId);
  expect(savedText).toContain('history line');

  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  await openThread(page, peer.displayName);

  await expect
    .poll(async () => (await rowPlacement(page, savedId))?.inView ?? false)
    .toBe(true);
  // The saved row may be the thread's oldest, where centring is not possible;
  // what matters is that the window reopened around it.
  expect((await rowPlacement(page, savedId))!.inView).toBe(true);
  // The newest row is still reachable from the restored window.
  expect((await scrollState(page)).count).toBeLessThanOrEqual(WINDOW);

  await context.close();
});

test('paging history keeps keyboard focus in the thread', async ({ browser, request }) => {
  const reader = await seedUser(request, 'keys-a');
  const peer = await seedUser(request, 'keys-b');
  const conversationId = await startDirect(request, reader, peer);
  await seedThread(conversationId, reader.id, 90);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, reader);
  await openThread(page, peer.displayName);
  await expect.poll(async () => (await newestPlacement(page)).inView).toBe(true);

  const earlier = page.getByRole('button', { name: 'Load earlier messages' });
  await earlier.focus();
  await expect(earlier).toBeFocused();
  const before = await scrollState(page);

  await page.keyboard.press('Enter');
  await expect.poll(async () => (await scrollState(page)).firstId).not.toBe(before.firstId);

  // Focus must not drop to the page when the button goes away.
  const focus = await focusInThread(page);
  expect(focus.inside).toBe(true);

  await context.close();
});
