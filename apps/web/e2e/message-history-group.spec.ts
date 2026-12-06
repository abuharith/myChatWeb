/**
 * The same paging guarantees in a group thread.
 *
 * Group rows carry an author name over the bubble and open with day separators,
 * so they are taller and less uniform than the direct thread the other specs
 * page. The anchor arithmetic measures real rectangles, and this is where a
 * fixed row-height assumption would fall over.
 */
import { expect, test } from '@playwright/test';
import { cleanupE2eUsers, seedThread, seedUser, signIn, startGroup } from './helpers';
import { rowTop, scrollState, scrollTo, WINDOW } from './message-measure';

test.afterAll(cleanupE2eUsers);

test.use({ viewport: { width: 1280, height: 900 } });

test('pages a group thread without losing the row under the reader', async ({
  browser,
  request,
}) => {
  const owner = await seedUser(request, 'group-owner');
  const first = await seedUser(request, 'group-one');
  const second = await seedUser(request, 'group-two');
  const title = 'E2E long group thread';
  const conversationId = await startGroup(request, owner, [first, second], title);
  // Alternating senders give every other row an author name above its bubble.
  await seedThread(conversationId, [owner.id, first.id, second.id], 150);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, owner);
  await page.getByText(title, { exact: true }).first().click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();

  // The peer names are what make the rows taller than a direct thread's.
  await expect(page.getByText(first.displayName, { exact: true }).first()).toBeVisible();

  const opening = await scrollState(page);
  expect(opening.lastId).not.toBeNull();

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
    expect((await scrollState(page)).count).toBeLessThanOrEqual(WINDOW);
  }

  await context.close();
});
