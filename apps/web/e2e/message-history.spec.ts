/**
 * A long thread in a real Chromium.
 *
 * The jsdom scroll tests cannot see layout, so they cannot catch a jump that
 * centres the hit and then has the next layout pass pull it back out of view.
 * This spec measures the real viewport: a thread opens on its newest row,
 * paging backwards holds the row under the reader still, paging forwards reaches
 * the end again, and a search jump centres its hit and leaves it centred after
 * the flash clears.
 */
import { expect, test, type Page } from '@playwright/test';
import { cleanupE2eUsers, seedThread, seedUser, signIn, startDirect } from './helpers';
import {
  newestPlacement,
  rowPlacement,
  rowTop,
  scrollState,
  scrollTo,
  WINDOW,
} from './message-measure';

const TOTAL = 200;

test.afterAll(cleanupE2eUsers);

test.use({ viewport: { width: 1280, height: 900 } });

async function openThread(page: Page, peerName: string): Promise<void> {
  await page.getByText(peerName, { exact: true }).first().click();
  await expect(page.getByRole('heading', { name: peerName, level: 1 })).toBeVisible();
}

test('opens a long thread at its newest row and pages history both ways', async ({
  browser,
  request,
}) => {
  const reader = await seedUser(request, 'history-a');
  const peer = await seedUser(request, 'history-b');
  const conversationId = await startDirect(request, reader, peer);
  await seedThread(conversationId, reader.id, TOTAL);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, reader);
  await openThread(page, peer.displayName);

  // Opening lands on the newest row, not the top of the first page.
  await expect.poll(async () => (await newestPlacement(page)).inView).toBe(true);
  const opening = await scrollState(page);
  expect(opening.lastId).not.toBeNull();
  expect(opening.count).toBeLessThanOrEqual(WINDOW);
  const newest = await newestPlacement(page);
  expect(newest.gapBelow).toBeGreaterThanOrEqual(-2);
  expect(newest.gapBelow).toBeLessThanOrEqual(24);
  expect(newest.text).toContain(`history line ${TOTAL}`);

  // Backwards: the window slides a page at a time and never grows past its cap,
  // while the row the reader is looking at stays where it was.
  const pagingStarted = Date.now();
  let previous = opening;
  for (let index = 0; index < 4; index += 1) {
    if ((await page.getByRole('button', { name: 'Load earlier messages' }).count()) === 0)
      break;
    await scrollTo(page, 'top');
    const before = await scrollState(page);
    const anchorId = before.anchorId!;
    const anchorTop = (await rowTop(page, anchorId))!;
    await page.getByRole('button', { name: 'Load earlier messages' }).click();
    await expect
      .poll(async () => (await scrollState(page)).firstId)
      .not.toBe(before.firstId);
    const next = await scrollState(page);
    expect(next.count).toBeLessThanOrEqual(WINDOW);
    expect(next.count).toBeGreaterThanOrEqual(before.count);
    // The row under the reader is still in the window and has not moved.
    const movedTop = await rowTop(page, anchorId);
    expect(movedTop).not.toBeNull();
    expect(Math.abs(movedTop! - anchorTop)).toBeLessThanOrEqual(2);
    previous = next;
  }
  expect(previous.count).toBe(WINDOW);
  // A smoke ceiling rather than a benchmark: four pages over a 120-row window
  // take a couple of seconds, so a number near this one means the layout has
  // turned quadratic and the window cap is no longer buying anything.
  expect(Date.now() - pagingStarted).toBeLessThan(10_000);

  // Forwards: each page appended at the bottom carries the reader down until
  // the newest row is back on screen and the button goes away.
  for (let index = 0; index < 5; index += 1) {
    if ((await page.getByRole('button', { name: 'Load newer messages' }).count()) === 0)
      break;
    const before = await scrollState(page);
    await expect
      .poll(
        async () => {
          await scrollTo(page, 'bottom');
          return (await scrollState(page)).lastId;
        },
        { timeout: 15_000 },
      )
      .not.toBe(before.lastId);
  }
  await expect(page.getByRole('button', { name: 'Load newer messages' })).toHaveCount(0);

  await scrollTo(page, 'bottom');
  await expect.poll(async () => (await scrollState(page)).bottomGap).toBeLessThanOrEqual(2);
  const end = await scrollState(page);
  expect(end.count).toBeLessThanOrEqual(WINDOW);
  const endRow = await page.evaluate(() => {
    const element = document.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    const rows = [...element.querySelectorAll<HTMLElement>('[data-message-id]')];
    const last = rows[rows.length - 1];
    const viewport = element.getBoundingClientRect();
    const rect = last!.getBoundingClientRect();
    return {
      inView: rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1,
      text: last?.textContent ?? '',
    };
  });
  expect(endRow.inView).toBe(true);
  expect(endRow.text).toContain(`history line ${TOTAL}`);

  await context.close();
});

test('a search jump centres its hit and keeps it in view', async ({ browser, request }) => {
  const reader = await seedUser(request, 'jump-a');
  const peer = await seedUser(request, 'jump-b');
  const conversationId = await startDirect(request, reader, peer);
  await seedThread(conversationId, reader.id, TOTAL);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, reader);
  await openThread(page, peer.displayName);
  await expect.poll(async () => (await newestPlacement(page)).inView).toBe(true);

  await page.getByRole('button', { name: 'Search messages' }).click();
  const dialog = page.getByRole('dialog', { name: 'Search messages' });
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder('Words from any channel').fill('history line 25');
  await expect(dialog.getByText(/\d+\+? found/)).toBeVisible();
  await dialog.locator('li button').first().click();
  await expect(dialog).toBeHidden();

  // The hit flashes once the jump page has loaded.
  const flash = page.locator('[data-message-id][data-focused="true"]');
  await expect(flash).toHaveCount(1);
  const hitId = (await flash.getAttribute('data-message-id'))!;

  // Centred means centred in the scrollport, not merely on screen. The jump
  // lands the hit in the middle of the visible area with newer rows below it.
  await expect
    .poll(async () => (await rowPlacement(page, hitId))?.inView ?? false)
    .toBe(true);
  const placed = (await rowPlacement(page, hitId))!;
  expect(Math.abs(placed.offset)).toBeLessThanOrEqual(4);

  // Clearing the flash re-renders the list. If the anchor was not re-read after
  // centring, that pass restores the pre-jump offset and the hit leaves the
  // viewport; keep checking after the flash is gone.
  await expect(flash).toHaveCount(0, { timeout: 6_000 });
  const settled = (await rowPlacement(page, hitId))!;
  expect(settled.inView).toBe(true);
  expect(Math.abs(settled.offset)).toBeLessThanOrEqual(4);

  // The jump window is still a bounded window, so paging forwards from it works.
  const jumped = await scrollState(page);
  expect(jumped.count).toBeLessThanOrEqual(WINDOW);
  expect(jumped.count).toBeGreaterThan(30);

  await context.close();
});

test('marks the matched words in a search snippet', async ({ browser, request }) => {
  const reader = await seedUser(request, 'snippet-a');
  const peer = await seedUser(request, 'snippet-b');
  const conversationId = await startDirect(request, reader, peer);
  await seedThread(conversationId, reader.id, 60);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, reader);
  await openThread(page, peer.displayName);

  await page.getByRole('button', { name: 'Search messages' }).click();
  const dialog = page.getByRole('dialog', { name: 'Search messages' });
  await dialog.getByPlaceholder('Words from any channel').fill('history line 25');
  await expect(dialog.getByText(/\d+\+? found/)).toBeVisible();

  const firstHit = dialog.locator('li button').first();
  await expect(firstHit).toBeVisible();

  // The server marks matches with U+0001/U+0002 instead of HTML; the panel has to
  // turn those into <mark>, one per matched lexeme.
  const marks = firstHit.locator('mark');
  await expect.poll(async () => marks.count()).toBeGreaterThanOrEqual(2);
  const marked = (await marks.allTextContents()).map((text) => text.trim().toLowerCase());
  expect(marked).toContain('history');
  expect(marked).toContain('line');
  expect(marked.join(' ')).toContain('25');

  // A sentinel that reaches the DOM would render as nothing and leave the match
  // unmarked, so check the rendered text carries neither character.
  const rendered = (await firstHit.evaluate((element) => element.textContent)) ?? '';
  expect(rendered).not.toContain('\u0001');
  expect(rendered).not.toContain('\u0002');

  await context.close();
});

test('pages history on a phone-sized viewport without losing the row', async ({
  browser,
  request,
}) => {
  // The tolerances above are tuned for a tall scrollport; a short one is where a
  // fixed pixel assumption would show up.
  const reader = await seedUser(request, 'mobile-a');
  const peer = await seedUser(request, 'mobile-b');
  const conversationId = await startDirect(request, reader, peer);
  await seedThread(conversationId, reader.id, 120);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await signIn(page, reader);
  await openThread(page, peer.displayName);
  await expect.poll(async () => (await newestPlacement(page)).inView).toBe(true);

  for (let index = 0; index < 3; index += 1) {
    if ((await page.getByRole('button', { name: 'Load earlier messages' }).count()) === 0)
      break;
    await scrollTo(page, 'top');
    const before = await scrollState(page);
    const anchorId = before.anchorId!;
    const anchorTop = (await rowTop(page, anchorId))!;
    await page.getByRole('button', { name: 'Load earlier messages' }).click();
    await expect
      .poll(async () => (await scrollState(page)).firstId)
      .not.toBe(before.firstId);
    const movedTop = await rowTop(page, anchorId);
    expect(movedTop).not.toBeNull();
    expect(Math.abs(movedTop! - anchorTop)).toBeLessThanOrEqual(2);
  }

  const end = await scrollState(page);
  expect(end.count).toBeLessThanOrEqual(WINDOW);

  await context.close();
});
