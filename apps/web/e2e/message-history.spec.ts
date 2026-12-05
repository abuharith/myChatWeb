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
import { cleanupE2eUsers, prisma, register, signIn, startDirect } from './helpers';

const TOTAL = 200;
/** Rows the client keeps in memory; forward and backward paging slide it. */
const WINDOW = 120;

test.afterAll(cleanupE2eUsers);

test.use({ viewport: { width: 1280, height: 900 } });

/** Seeding through the database keeps the thread long without 200 sends. */
async function seedThread(conversationId: string, senderId: string): Promise<void> {
  const base = Date.now() - TOTAL * 60_000;
  await prisma.message.createMany({
    data: Array.from({ length: TOTAL }, (_, index) => ({
      conversationId,
      senderId,
      clientId: `e2e-history-${index + 1}`,
      body: `history line ${index + 1}`,
      createdAt: new Date(base + index * 60_000),
    })),
  });
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { lastMessageAt: new Date(base + TOTAL * 60_000) },
  });
}

interface ScrollState {
  count: number;
  firstId: string | null;
  lastId: string | null;
  bottomGap: number;
  /** First row still visible at the top of the scrollport. */
  anchorId: string | null;
  anchorTop: number | null;
}

/** Reads the scroller and its rows as the browser laid them out. */
async function scrollState(page: Page): Promise<ScrollState> {
  return page.evaluate(() => {
    const element = document.querySelector('[aria-live="polite"]') as HTMLElement | null;
    if (!element) throw new Error('message scroller missing');
    const viewport = element.getBoundingClientRect();
    const rows = [...element.querySelectorAll<HTMLElement>('[data-message-id]')];
    const anchor =
      rows.find((row) => row.getBoundingClientRect().bottom - viewport.top > 0) ?? null;
    return {
      count: rows.length,
      firstId: rows[0]?.dataset.messageId ?? null,
      lastId: rows[rows.length - 1]?.dataset.messageId ?? null,
      bottomGap: element.scrollHeight - element.scrollTop - element.clientHeight,
      anchorId: anchor?.dataset.messageId ?? null,
      anchorTop: anchor ? anchor.getBoundingClientRect().top - viewport.top : null,
    };
  });
}

/** The last row in the thread, measured against the scrollport. */
async function newestPlacement(page: Page) {
  return page.evaluate(() => {
    const element = document.querySelector('[aria-live="polite"]') as HTMLElement | null;
    if (!element) throw new Error('message scroller missing');
    const rows = [...element.querySelectorAll<HTMLElement>('[data-message-id]')];
    const last = rows[rows.length - 1];
    if (!last) return { inView: false, gapBelow: Number.NaN, text: '' };
    const viewport = element.getBoundingClientRect();
    const rect = last.getBoundingClientRect();
    return {
      inView: rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1,
      // The list has bottom padding, so a bottom-aligned row sits a few pixels
      // clear of the scrollport's edge once the padding has been scrolled past.
      gapBelow: viewport.bottom - rect.bottom,
      text: last.textContent ?? '',
    };
  });
}

/** Top edge of one row relative to the top of the scrollport. */
async function rowTop(page: Page, messageId: string): Promise<number | null> {
  return page.evaluate((id) => {
    const element = document.querySelector('[aria-live="polite"]') as HTMLElement | null;
    if (!element) throw new Error('message scroller missing');
    const row = element.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
    if (!row) return null;
    return row.getBoundingClientRect().top - element.getBoundingClientRect().top;
  }, messageId);
}

/** Where a row sits in the scrollport; positive offset means below centre. */
async function rowPlacement(page: Page, messageId: string) {
  return page.evaluate((id) => {
    const element = document.querySelector('[aria-live="polite"]') as HTMLElement | null;
    if (!element) throw new Error('message scroller missing');
    const row = element.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
    if (!row) return null;
    const viewport = element.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    return {
      offset: (rect.top + rect.bottom) / 2 - (viewport.top + viewport.bottom) / 2,
      inView: rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1,
    };
  }, messageId);
}

async function scrollTo(page: Page, edge: 'top' | 'bottom'): Promise<void> {
  await page.evaluate((target) => {
    const element = document.querySelector('[aria-live="polite"]') as HTMLElement;
    element.scrollTop = target === 'top' ? 0 : element.scrollHeight;
    element.dispatchEvent(new Event('scroll'));
  }, edge);
}

test('opens a long thread at its newest row and pages history both ways', async ({
  browser,
  request,
}) => {
  const reader = await register(request, 'history-a');
  const peer = await register(request, 'history-b');
  const conversationId = await startDirect(request, reader, peer);
  await seedThread(conversationId, reader.id);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, reader);

  await page.getByText(peer.displayName, { exact: true }).first().click();
  await expect(page.getByRole('heading', { name: peer.displayName, level: 1 })).toBeVisible();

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
  let previous = opening;
  for (let index = 0; index < 4; index += 1) {
    if ((await page.getByRole('button', { name: 'Load earlier messages' }).count()) === 0) break;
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

  // Forwards: each page appended at the bottom carries the reader down until
  // the newest row is back on screen and the button goes away.
  for (let index = 0; index < 5; index += 1) {
    if ((await page.getByRole('button', { name: 'Load newer messages' }).count()) === 0) break;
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
    const element = document.querySelector('[aria-live="polite"]') as HTMLElement;
    const rows = [...element.querySelectorAll<HTMLElement>('[data-message-id]')];
    const last = rows[rows.length - 1];
    const viewport = element.getBoundingClientRect();
    const rect = last.getBoundingClientRect();
    return {
      inView: rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1,
      text: last.textContent ?? '',
    };
  });
  expect(endRow.inView).toBe(true);
  expect(endRow.text).toContain(`history line ${TOTAL}`);

  await context.close();
});

test('a search jump centres its hit and keeps it in view', async ({ browser, request }) => {
  const reader = await register(request, 'jump-a');
  const peer = await register(request, 'jump-b');
  const conversationId = await startDirect(request, reader, peer);
  await seedThread(conversationId, reader.id);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, reader);

  await page.getByText(peer.displayName, { exact: true }).first().click();
  await expect(page.getByRole('heading', { name: peer.displayName, level: 1 })).toBeVisible();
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
  await expect.poll(async () => (await rowPlacement(page, hitId))?.inView ?? false).toBe(true);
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
