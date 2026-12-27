import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

// The push service is replaced so these checks see exactly who was asked for a
// push and with what. Everything else — the app, the database, the settings row
// and the conversation — is real.
const sendToSubscriptions = vi.hoisted(() => vi.fn());
const socketsOnline = vi.hoisted(() => vi.fn());

vi.mock('../src/services/push.service', () => ({
  isEnabled: () => true,
  publicKey: () => 'test-public-key',
  sendToUser: vi.fn(),
  subscribe: vi.fn(),
  list: vi.fn(),
  unsubscribe: vi.fn(),
  releaseOtherAccounts: vi.fn().mockResolvedValue(0),
  sendToSubscriptions,
}));

// Presence only decides who has a tab open here; the rest of the realtime layer
// stays real, so the app still emits its events.
vi.mock('../src/lib/realtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/realtime')>();
  return { ...actual, socketsOnline };
});

import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { pushQueue } from '../src/lib/push-queue';

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const accounts = {
  sender: {
    username: `mpush_a_${suffix}`,
    displayName: 'Push Ashka',
    email: `mpush_a_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  recipient: {
    username: `mpush_b_${suffix}`,
    displayName: 'Push Rune',
    email: `mpush_b_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
};

const tokens: Record<keyof typeof accounts, string> = { sender: '', recipient: '' };
const ids: Record<keyof typeof accounts, string> = { sender: '', recipient: '' };
let conversationId = '';
// The recipient's one device. The push decision is made per subscription now,
// so an account needs a subscribed device for a push to be considered.
let deviceId = '';

/** `HH:MM` on a named clock, which is where the account reads its window. */
function hhmm(date: Date, timeZone = 'UTC'): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return `${parts.find((part) => part.type === 'hour')?.value}:${parts.find((part) => part.type === 'minute')?.value}`;
}

function setQuietHours(
  start: string | null,
  end: string | null,
  timeZone: string | null = null,
) {
  return prisma.userSettings.update({
    where: { userId: ids.recipient },
    data: { dndStartsAt: start, dndEndsAt: end, timeZone },
  });
}

// Far from UTC, so a window set on this clock cannot match the UTC hour by luck.
const QUIET_ZONE = 'Pacific/Kiritimati';

function send(clientId: string, body: string) {
  return request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(tokens.sender))
    .send({ clientId, type: 'TEXT', body });
}

/** Push work runs after the response; tests wait for the queue to finish. */
function settlePush() {
  return pushQueue.onIdle();
}

describe('message delivery pushes', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: {
        username: { in: Object.values(accounts).map((account) => account.username) },
      },
    });

    for (const key of Object.keys(accounts) as Array<keyof typeof accounts>) {
      const response = await request(app)
        .post('/v1/auth/register')
        .send(accounts[key])
        .expect(201);
      tokens[key] = response.body.data.accessToken;
      ids[key] = response.body.data.user.id;
    }

    const conversation = await request(app)
      .post('/v1/conversations')
      .set(auth(tokens.sender))
      .send({ type: 'DIRECT', participantId: ids.recipient })
      .expect(201);
    conversationId = conversation.body.data.conversation.id;

    // The push service is mocked, so the row is written straight, not by route.
    const stored = await prisma.pushSubscription.create({
      data: {
        userId: ids.recipient,
        endpoint: `https://push.example.test/${suffix}/device`,
        p256dh: 'BOr8n2p0Xz1k-message-push',
        auth: 'k3y-message-push',
      },
    });
    deviceId = stored.id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: {
        username: { in: Object.values(accounts).map((account) => account.username) },
      },
    });
    await prisma.$disconnect();
  });

  beforeEach(() => {
    sendToSubscriptions.mockReset();
    sendToSubscriptions.mockResolvedValue({ enabled: true, sent: 1, failed: 0, removed: 0 });
    // No tab open unless a test says so.
    socketsOnline.mockReset();
    socketsOnline.mockResolvedValue(new Set<string>());
  });

  it('pushes a new message to the recipient who has no tab open', async () => {
    await send(crypto.randomUUID(), 'The gate holds').expect(201);
    await settlePush();

    expect(sendToSubscriptions).toHaveBeenCalledTimes(1);
    const [rows, payload] = sendToSubscriptions.mock.calls[0]!;
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(deviceId);
    expect(rows[0].userId).toBe(ids.recipient);
    expect(payload).toEqual({
      title: 'Push Ashka',
      body: 'The gate holds',
      url: `/?conversation=${conversationId}`,
      tag: `conversation:${conversationId}`,
    });
  });

  it('does not push again when the same client id is retried', async () => {
    const clientId = crypto.randomUUID();

    await send(clientId, 'One ember').expect(201);
    await send(clientId, 'One ember').expect(200);
    await settlePush();

    expect(sendToSubscriptions).toHaveBeenCalledTimes(1);
  });

  it('sends nothing to a recipient who muted push', async () => {
    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(tokens.recipient))
      .send({ pushEnabled: false })
      .expect(200);

    await send(crypto.randomUUID(), 'Quiet night').expect(201);
    await settlePush();
    expect(sendToSubscriptions).not.toHaveBeenCalled();

    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(tokens.recipient))
      .send({ pushEnabled: true })
      .expect(200);
  });

  it('skips the push inside the recipient quiet hours', async () => {
    const now = Date.now();
    await setQuietHours(
      hhmm(new Date(now - 3_600_000), QUIET_ZONE),
      hhmm(new Date(now + 3_600_000), QUIET_ZONE),
      QUIET_ZONE,
    );

    try {
      await send(crypto.randomUUID(), 'Shh, night').expect(201);
      await settlePush();
      expect(sendToSubscriptions).not.toHaveBeenCalled();
    } finally {
      await setQuietHours(null, null);
    }
  });

  it('pushes outside the recipient quiet hours', async () => {
    const now = Date.now();
    await setQuietHours(
      hhmm(new Date(now + 7_200_000), QUIET_ZONE),
      hhmm(new Date(now + 10_800_000), QUIET_ZONE),
      QUIET_ZONE,
    );

    try {
      await send(crypto.randomUUID(), 'Daylight').expect(201);
      await settlePush();
      expect(sendToSubscriptions).toHaveBeenCalledTimes(1);
    } finally {
      await setQuietHours(null, null);
    }
  });

  it('reads the window on each device zone, not on the account zone', async () => {
    const now = Date.now();
    // The account fallback says quiet this moment ...
    await setQuietHours(
      hhmm(new Date(now - 3_600_000), QUIET_ZONE),
      hhmm(new Date(now + 3_600_000), QUIET_ZONE),
      QUIET_ZONE,
    );
    // ... but this device reported a zone where that window is long past.
    await prisma.pushSubscription.update({
      where: { id: deviceId },
      data: { timeZone: 'UTC' },
    });

    try {
      await send(crypto.randomUUID(), 'One clock each').expect(201);
      await settlePush();
      expect(sendToSubscriptions).toHaveBeenCalledTimes(1);
      const [rows] = sendToSubscriptions.mock.calls[0]!;
      expect(rows[0]).toMatchObject({ id: deviceId, timeZone: 'UTC' });
    } finally {
      await prisma.pushSubscription.update({
        where: { id: deviceId },
        data: { timeZone: null },
      });
      await setQuietHours(null, null);
    }
  });

  it('pushes a mention even when the mentioned account has a tab open', async () => {
    socketsOnline.mockResolvedValue(new Set([ids.recipient]));

    // An open tab already has an ordinary message, so no push goes out.
    await send(crypto.randomUUID(), 'No mention here').expect(201);
    await settlePush();
    expect(sendToSubscriptions).not.toHaveBeenCalled();

    await send(
      crypto.randomUUID(),
      `@${accounts.recipient.username} the gate holds`,
    ).expect(201);
    await settlePush();

    expect(sendToSubscriptions).toHaveBeenCalledTimes(1);
    const [rows, payload] = sendToSubscriptions.mock.calls[0]!;
    expect(rows[0].id).toBe(deviceId);
    expect(payload).toEqual({
      title: 'Push Ashka',
      body: `Mentioned you: @${accounts.recipient.username} the gate holds`,
      url: `/?conversation=${conversationId}`,
      tag: `conversation:${conversationId}`,
    });
  });

  it('does not push a mention of an account outside the conversation', async () => {
    socketsOnline.mockResolvedValue(new Set([ids.recipient]));

    await send(crypto.randomUUID(), '@someone_else the gate holds').expect(201);
    await settlePush();

    expect(sendToSubscriptions).not.toHaveBeenCalled();
  });

  it('pushes a missed call to the callee who has no tab open', async () => {
    const created = await request(app)
      .post('/v1/calls')
      .set(auth(tokens.sender))
      .send({ conversationId, kind: 'AUDIO' })
      .expect(201);
    const callId = created.body.data.call.id as string;

    // The caller withdraws before an answer: the callee missed the call.
    await request(app).post(`/v1/calls/${callId}/end`).set(auth(tokens.sender)).expect(200);
    await settlePush();

    const missed = sendToSubscriptions.mock.calls.filter(
      ([, payload]) => payload.body === 'Missed call',
    );
    expect(missed).toHaveLength(1);
    const [rows, payload] = missed[0]!;
    expect(rows[0].id).toBe(deviceId);
    expect(rows[0].userId).toBe(ids.recipient);
    expect(payload).toEqual({
      title: 'Push Ashka',
      body: 'Missed call',
      url: `/?conversation=${conversationId}`,
      tag: `call:${callId}`,
    });
  });

  it('does not push a missed call to a callee whose tab is open', async () => {
    socketsOnline.mockResolvedValue(new Set([ids.recipient]));

    const created = await request(app)
      .post('/v1/calls')
      .set(auth(tokens.sender))
      .send({ conversationId, kind: 'VIDEO' })
      .expect(201);
    const callId = created.body.data.call.id as string;

    await request(app).post(`/v1/calls/${callId}/end`).set(auth(tokens.sender)).expect(200);
    await settlePush();

    expect(
      sendToSubscriptions.mock.calls.filter(
        ([, payload]) => payload.body === 'Missed video call',
      ),
    ).toHaveLength(0);
  });

  it('does not push a group message to a recipient who blocked the sender', async () => {
    const group = await request(app)
      .post('/v1/conversations')
      .set(auth(tokens.sender))
      .send({ type: 'GROUP', title: 'Push block', memberIds: [ids.recipient] })
      .expect(201);
    const groupId = group.body.data.conversation.id as string;

    try {
      await request(app)
        .post('/v1/contacts/blocks')
        .set(auth(tokens.recipient))
        .send({ userId: ids.sender })
        .expect(201);

      await request(app)
        .post(`/v1/conversations/${groupId}/messages`)
        .set(auth(tokens.sender))
        .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: 'Hidden from push' })
        .expect(201);
      await settlePush();

      expect(sendToSubscriptions).not.toHaveBeenCalled();
    } finally {
      await request(app)
        .delete(`/v1/contacts/blocks/${ids.sender}`)
        .set(auth(tokens.recipient))
        .expect(200);
      await prisma.conversation.deleteMany({ where: { id: groupId } });
    }
  });

  it('answers a send while the push endpoint is stalled', async () => {
    let release!: (result: { enabled: true; sent: number; failed: number; removed: number }) => void;
    const stalled = new Promise<{ enabled: true; sent: number; failed: number; removed: number }>(
      (resolve) => {
        release = resolve;
      },
    );
    sendToSubscriptions.mockReturnValue(stalled);

    // If the send waited for the push, this request would hang until the test
    // timed out. It must answer with the stored message while push is pending.
    const response = await send(crypto.randomUUID(), 'Do not wait for push').expect(201);
    expect(response.body.data.message.body).toBe('Do not wait for push');

    release({ enabled: true, sent: 1, failed: 0, removed: 0 });
    await settlePush();
    expect(sendToSubscriptions).toHaveBeenCalledTimes(1);
  });
});
