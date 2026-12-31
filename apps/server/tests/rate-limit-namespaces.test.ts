import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { RATE_LIMITS } from '@voidlink/shared';
import { createLimiters } from '../src/http/routes';
import { RedisRateLimitStore } from '../src/lib/rate-limit-store';
import { FakeRedis, asClient } from './helpers/fake-redis';

/** Every limiter set gets stores that talk to one fake Redis. */
const sharedStore = (fake: FakeRedis) => (namespace: string) =>
  new RedisRateLimitStore(namespace, asClient(fake));

/** One limiter set stands for one server process; a second set is a restart. */
const appFor = (limiters: ReturnType<typeof createLimiters>) => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.post('/calls', limiters.calls, (_req, res) => {
    res.json({ ok: true });
  });
  app.post('/uploads', limiters.uploads, (_req, res) => {
    res.json({ ok: true });
  });
  app.post('/invite', limiters.inviteAttempts, (_req, res) => {
    res.json({ ok: true });
  });
  app.post('/session', limiters.session, (_req, res) => {
    res.json({ ok: true });
  });
  app.post(
    '/admin',
    (req: Request, _res: Response, next: NextFunction) => {
      (req as Request & { auth?: { userId: string; role: string } }).auth = {
        userId: 'admin-1',
        role: 'ADMIN',
      };
      next();
    },
    limiters.admin,
    (_req, res) => {
      res.json({ ok: true });
    },
  );
  return app;
};

describe('shared rate limit buckets', () => {
  it('counts calls and uploads in Redis under their own key spaces', async () => {
    const fake = new FakeRedis();
    const app = appFor(createLimiters(sharedStore(fake)));

    await request(app).post('/calls').expect(200);
    await request(app).post('/uploads').expect(200);

    const keys = [...fake.counts.keys()];
    expect(keys).toContain('rl:calls:anonymous');
    // Uploads key by client address, so only its namespace is fixed.
    expect(keys.filter((key) => key.startsWith('rl:uploads:'))).toHaveLength(1);
    expect(keys.filter((key) => key.startsWith('rl:search:'))).toHaveLength(0);
    expect(fake.evals.map((call) => call.windowMs)).toEqual([60_000, 60_000]);
  });

  it('keeps the calls budget spent after a restart', async () => {
    const fake = new FakeRedis();
    const before = appFor(createLimiters(sharedStore(fake)));

    for (let attempt = 0; attempt < RATE_LIMITS.calls; attempt += 1) {
      await request(before).post('/calls').expect(200);
    }
    await request(before).post('/calls').expect(429);

    // New limiters and new stores are what a restarted process makes; the
    // bucket lives in Redis, so it is still spent.
    const after = appFor(createLimiters(sharedStore(fake)));
    await request(after).post('/calls').expect(429);

    const spent = await fake.counts.get('rl:calls:anonymous');
    expect(spent?.hits).toBe(RATE_LIMITS.calls + 2);
  });

  it('shares the upload bucket across instances without touching calls', async () => {
    const fake = new FakeRedis();
    const first = appFor(createLimiters(sharedStore(fake)));

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await request(first).post('/uploads').expect(200);
    }
    await request(first).post('/uploads').expect(429);

    const restarted = appFor(createLimiters(sharedStore(fake)));
    await request(restarted).post('/uploads').expect(429);
    // The upload bucket is not the call bucket, so calls still start fresh.
    await request(restarted).post('/calls').expect(200);
  });

  it('limits session routes per client and admin actions per admin account', async () => {
    const fake = new FakeRedis();
    const app = appFor(createLimiters(sharedStore(fake)));

    for (let attempt = 0; attempt < RATE_LIMITS.session; attempt += 1) {
      await request(app).post('/session').expect(200);
    }
    await request(app).post('/session').expect(429);
    expect([...fake.counts.keys()].some((key) => key.startsWith('rl:session:'))).toBe(true);

    for (let attempt = 0; attempt < RATE_LIMITS.admin; attempt += 1) {
      await request(app).post('/admin').expect(200);
    }
    await request(app).post('/admin').expect(429);
    expect(fake.counts.has('rl:admin:admin-1')).toBe(true);
    expect([...fake.counts.keys()].filter((key) => key.startsWith('rl:admin:'))).toHaveLength(1);
    // Admin and session buckets do not spend the upload or call budgets.
    await request(app).post('/calls').expect(200);
    await request(app).post('/uploads').expect(200);
  });

  it('limits invite attempts per client when the app requires invites', async () => {
    const fake = new FakeRedis();
    const app = appFor(createLimiters(sharedStore(fake)));
    // The limiter is skipped unless the app sets the invite-only flag and the
    // request carries a code, so a plain server keeps the old sign-up flow.
    await request(app).post('/invite').send({ inviteCode: 'guess' }).expect(200);
    expect(fake.counts.size).toBe(0);

    app.locals.inviteOnly = true;
    for (let attempt = 0; attempt < RATE_LIMITS.inviteAttempts; attempt += 1) {
      await request(app)
        .post('/invite')
        .set('X-Forwarded-For', '203.0.113.7')
        .send({ inviteCode: 'guess' })
        .expect(200);
    }
    await request(app)
      .post('/invite')
      .set('X-Forwarded-For', '203.0.113.7')
      .send({ inviteCode: 'guess' })
      .expect(429);
    expect(fake.counts.has('rl:invite-attempts:203.0.113.7')).toBe(true);
  });
});
