/**
 * Group calls in real Chromium against a real LiveKit server: three accounts
 * join one room, each decodes the other two cameras, and one participant
 * leaving does not end the call for the rest.
 *
 * CI starts the LiveKit binary and sets LIVEKIT_URL / LIVEKIT_API_KEY /
 * LIVEKIT_API_SECRET, which the Playwright config forwards to the API.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  cleanupE2eUsers,
  openTab,
  prisma,
  register,
  signIn,
  type TestUser,
} from './helpers';

test.afterAll(cleanupE2eUsers);

async function startGroup(
  request: APIRequestContext,
  owner: TestUser,
  members: TestUser[],
  title: string,
): Promise<void> {
  const response = await request.post('/v1/conversations', {
    headers: { Authorization: `Bearer ${owner.token}` },
    data: { type: 'GROUP', title, memberIds: members.map((member) => member.id) },
  });
  expect(response.status(), await response.text()).toBe(201);
}

async function startGroupCall(page: Page, title: string): Promise<void> {
  const channel = page.getByText(title, { exact: true });
  await expect(channel).toBeVisible();
  await channel.first().click();
  await page.getByRole('button', { name: 'Start a group video call' }).click();
  const confirm = page.getByRole('button', { name: 'Start call' });
  try {
    await confirm.waitFor({ state: 'visible', timeout: 2000 });
    await confirm.click();
  } catch {
    // Not the first call on this browser: no explainer appeared.
  }
}

/** Decoded video elements on the page, i.e. cameras actually arriving. */
async function decodedVideos(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      Array.from(document.querySelectorAll('[data-testid="group-video"]')).filter(
        (element) => (element as HTMLVideoElement).videoWidth > 0,
      ).length,
  );
}

test.describe('group calls over LiveKit', () => {
  test('connects three participants and lets one leave without ending the call', async ({
    browser,
    request,
  }) => {
    const owner = await register(request, 'group-owner');
    const second = await register(request, 'group-second');
    const third = await register(request, 'group-third');
    const title = `E2E raid ${owner.id.slice(0, 6)}`;
    await startGroup(request, owner, [second, third], title);

    const contexts = await Promise.all([
      browser.newContext(),
      browser.newContext(),
      browser.newContext(),
    ]);
    const [ownerTab, secondTab, thirdTab] = await Promise.all(
      contexts.map((context) => context.newPage()),
    );
    await signIn(ownerTab, owner);
    await signIn(secondTab, second);
    await signIn(thirdTab, third);

    await startGroupCall(ownerTab, title);
    for (const page of [secondTab, thirdTab]) {
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Accept', exact: true })
        .click();
    }

    // Every participant sees the same room: one tile per person and a running
    // timer once the SFU connection is up.
    for (const page of [ownerTab, secondTab, thirdTab]) {
      await expect(page.getByTestId('group-call')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('group-timer')).toHaveText(/^\d+:\d{2}$/, {
        timeout: 30_000,
      });
      // Name the failure if a tab refused itself on the room lock.
      await expect(page.getByText('This call is already open in another tab')).toHaveCount(
        0,
      );
      await expect(page.getByTestId('group-tile')).toHaveCount(3, { timeout: 30_000 });
    }

    // The microphone is fake, the cameras are real: each page must decode the
    // two remote frames, so a room that connects but carries no video fails.
    for (const page of [ownerTab, secondTab, thirdTab]) {
      await expect.poll(() => decodedVideos(page), { timeout: 30_000 }).toBe(3);
    }

    // Leaving is per participant: the other two stay in the call.
    await ownerTab.getByTestId('group-hangup').click();
    await expect(ownerTab.getByTestId('group-call')).toBeHidden();
    await expect(secondTab.getByTestId('group-call')).toBeVisible();
    await expect(thirdTab.getByTestId('group-call')).toBeVisible();
    await expect(secondTab.getByTestId('group-tile')).toHaveCount(2, { timeout: 30_000 });

    for (const page of [secondTab, thirdTab]) {
      await page.getByTestId('group-hangup').click();
      await expect(page.getByTestId('group-call')).toBeHidden();
    }

    for (const context of contexts) await context.close();
  });

  test('rejoins a running call from a reloaded tab and refuses a second tab', async ({
    browser,
    request,
  }) => {
    const owner = await register(request, 'rejoin-owner');
    const second = await register(request, 'rejoin-second');
    const third = await register(request, 'rejoin-third');
    const title = `E2E rejoin ${owner.id.slice(0, 6)}`;
    await startGroup(request, owner, [second, third], title);

    const ownerContext = await browser.newContext();
    const secondContext = await browser.newContext();
    const thirdContext = await browser.newContext();
    const ownerTab = await ownerContext.newPage();
    const secondTab = await secondContext.newPage();
    const thirdTab = await thirdContext.newPage();
    await signIn(ownerTab, owner);
    await signIn(secondTab, second);
    await signIn(thirdTab, third);

    await startGroupCall(ownerTab, title);
    for (const page of [secondTab, thirdTab]) {
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Accept', exact: true })
        .click();
    }
    for (const page of [ownerTab, secondTab, thirdTab]) {
      await expect(page.getByTestId('group-call')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('group-tile')).toHaveCount(3, { timeout: 30_000 });
    }

    // A reload loses the ring, not the room: the conversation offers a Join.
    await ownerTab.reload();
    await expect(ownerTab.getByRole('navigation', { name: 'Primary' })).toBeVisible({
      timeout: 30_000,
    });
    // The list reports the running call on its own, before it is opened.
    await expect(ownerTab.getByTestId('call-presence')).toBeVisible({ timeout: 20_000 });
    await ownerTab.getByText(title, { exact: true }).first().click();
    await expect(ownerTab.getByTestId('join-group-call')).toBeVisible({ timeout: 20_000 });
    await ownerTab.getByTestId('join-group-call').click();
    await expect(ownerTab.getByTestId('group-call')).toBeVisible({ timeout: 30_000 });
    await expect(ownerTab.getByTestId('group-tile')).toHaveCount(3, { timeout: 30_000 });

    // The same account must not open the room twice: the second tab is refused
    // instead of stealing the identity and disconnecting the first tab.
    const duplicateTab = await openTab(ownerContext);
    await duplicateTab.getByText(title, { exact: true }).first().click();
    await expect(duplicateTab.getByTestId('join-group-call')).toBeVisible({
      timeout: 20_000,
    });
    await duplicateTab.getByTestId('join-group-call').click();
    await expect(
      duplicateTab.getByText('This call is already open in another tab'),
    ).toBeVisible({ timeout: 20_000 });
    await expect(duplicateTab.getByTestId('group-call')).toHaveCount(0);
    await expect(ownerTab.getByTestId('group-call')).toBeVisible();

    for (const page of [ownerTab, secondTab, thirdTab]) {
      await page.getByTestId('group-hangup').click();
      await expect(page.getByTestId('group-call')).toBeHidden();
    }

    await duplicateTab.close();
    await ownerContext.close();
    await secondContext.close();
    await thirdContext.close();
  });

  test('tells the first tab when the account joins the call from another device', async ({
    browser,
    request,
  }) => {
    const owner = await register(request, 'takeover-owner');
    const second = await register(request, 'takeover-second');
    const title = `E2E takeover ${owner.id.slice(0, 6)}`;
    await startGroup(request, owner, [second], title);

    const ownerContext = await browser.newContext();
    const secondContext = await browser.newContext();
    const ownerTab = await ownerContext.newPage();
    const secondTab = await secondContext.newPage();
    await signIn(ownerTab, owner);
    await signIn(secondTab, second);

    await startGroupCall(ownerTab, title);
    await secondTab
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Accept', exact: true })
      .click();
    for (const page of [ownerTab, secondTab]) {
      await expect(page.getByTestId('group-call')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('group-tile')).toHaveCount(2, { timeout: 30_000 });
    }

    // A seat belongs to the account, not the machine: opening the same call on
    // another device takes the room over. The tab that loses it must say so
    // rather than dropping the call silently.
    const deviceContext = await browser.newContext();
    const deviceTab = await deviceContext.newPage();
    await signIn(deviceTab, owner);
    await deviceTab.getByText(title, { exact: true }).first().click();
    await expect(deviceTab.getByTestId('join-group-call')).toBeVisible({ timeout: 20_000 });
    await deviceTab.getByTestId('join-group-call').click();
    await expect(deviceTab.getByTestId('group-call')).toBeVisible({ timeout: 30_000 });
    await expect(deviceTab.getByTestId('group-tile')).toHaveCount(2, { timeout: 30_000 });

    await expect(ownerTab.getByTestId('group-call')).toHaveCount(0, { timeout: 30_000 });
    await expect(ownerTab.getByTestId('call-notice')).toContainText('another device', {
      timeout: 30_000,
    });
    // The call itself is untouched: the other participant still sees the room.
    await expect(secondTab.getByTestId('group-tile')).toHaveCount(2);

    for (const page of [deviceTab, secondTab]) {
      await page.getByTestId('group-hangup').click();
      await expect(page.getByTestId('group-call')).toBeHidden();
    }

    await ownerContext.close();
    await secondContext.close();
    await deviceContext.close();
  });

  test('records the group call in history when the last participant leaves', async ({
    request,
  }) => {
    const owner = await register(request, 'history-owner');
    const guest = await register(request, 'history-guest');
    const title = `E2E ledger ${owner.id.slice(0, 6)}`;
    await startGroup(request, owner, [guest], title);

    const conversation = await prisma.conversation.findFirst({
      where: { title },
      select: { id: true },
    });
    expect(conversation).not.toBeNull();

    const created = await request.post('/v1/calls', {
      headers: { Authorization: `Bearer ${owner.token}` },
      data: { conversationId: conversation!.id, kind: 'AUDIO' },
    });
    expect(created.status(), await created.text()).toBe(201);
    const body = (await created.json()) as {
      data: { call: { id: string; scope: string } };
    };
    expect(body.data.call.scope).toBe('GROUP');

    const token = await request.post(`/v1/calls/${body.data.call.id}/token`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(token.status(), await token.text()).toBe(200);
    const tokenBody = (await token.json()) as {
      data: { room: string; url: string; token: string };
    };
    expect(tokenBody.data.room).toBe(`call:${body.data.call.id}`);
    expect(tokenBody.data.url).toBe(process.env.LIVEKIT_URL);
    expect(tokenBody.data.token.split('.')).toHaveLength(3);

    // Nobody answered; when the last invitee leaves, the ring is recorded as a
    // missed group call rather than staying live forever.
    for (const participant of [owner, guest]) {
      await request.post(`/v1/calls/${body.data.call.id}/participants/leave`, {
        headers: { Authorization: `Bearer ${participant.token}` },
      });
    }

    const history = await request.get('/v1/calls', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const historyBody = (await history.json()) as {
      data: { calls: { id: string; status: string; scope: string }[] };
    };
    const recorded = historyBody.data.calls.find((call) => call.id === body.data.call.id);
    expect(recorded?.status).toBe('MISSED');
    expect(recorded?.scope).toBe('GROUP');
  });
});
