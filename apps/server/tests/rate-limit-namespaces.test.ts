import express from 'express';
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
  app.post('/calls', limiters.calls, (_req, res) => {
    res.json({ ok: true });
  });
  app.post('/uploads', limiters.uploads, (_req, res) => {
    res.json({ ok: true });
  });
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
});
