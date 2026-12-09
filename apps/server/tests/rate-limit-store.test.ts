import { describe, expect, it } from 'vitest';
import type Redis from 'ioredis';
import type { Options } from 'express-rate-limit';
import { RedisRateLimitStore } from '../src/lib/rate-limit-store';

const WINDOW_MS = 60_000;

/** Stands in for Redis so both paths run without a server. */
class FakeRedis {
  status = 'ready';
  /** Flipped by a test to simulate a Redis that cannot be reached. */
  down = false;
  evals: Array<{ script: string; key: string; windowMs?: number }> = [];
  counts = new Map<string, { hits: number; expiresAt: number }>();

  async eval(script: string, _keys: number, key: string, windowMs?: number) {
    this.evals.push({ script, key, windowMs });
    if (this.down) throw new Error('connect ECONNREFUSED');

    const now = Date.now();
    let entry = this.counts.get(key);
    if (!entry || entry.expiresAt <= now) {
      entry = { hits: 0, expiresAt: now + (windowMs ?? WINDOW_MS) };
    }

    // The store's decrement script lowers the count and drops a spent key.
    if (script.includes('DECR')) {
      entry.hits = Math.max(0, entry.hits - 1);
      if (entry.hits === 0) this.counts.delete(key);
      else this.counts.set(key, entry);
      return entry.hits;
    }

    entry.hits += 1;
    this.counts.set(key, entry);
    return [entry.hits, Math.max(0, entry.expiresAt - now)];
  }

  async del(key: string) {
    if (this.down) throw new Error('connect ECONNREFUSED');
    this.counts.delete(key);
    return 1;
  }

  on() {
    return this;
  }

  once() {
    return this;
  }

  off() {
    return this;
  }

  disconnect() {
    this.status = 'end';
  }
}

const asClient = (fake: FakeRedis) => fake as unknown as Redis;
const newStore = (namespace: string, fake: FakeRedis) => {
  const store = new RedisRateLimitStore(namespace, asClient(fake));
  store.init({ windowMs: WINDOW_MS } as Options);
  return store;
};

describe('Redis rate limit store', () => {
  it('counts in Redis under the limiter namespace, shared by every instance', async () => {
    const redis = new FakeRedis();
    const first = newStore('search', redis);
    const second = newStore('search', redis);

    const seen: number[] = [];
    for (let attempt = 0; attempt < 30; attempt += 1) {
      seen.push((await first.increment('user-1')).totalHits);
    }
    // A second instance must spend the same budget, not a fresh one.
    seen.push((await second.increment('user-1')).totalHits);

    expect(seen.slice(0, 3)).toEqual([1, 2, 3]);
    expect(seen[29]).toBe(30);
    expect(seen[30]).toBe(31);
    expect(redis.evals[0]?.key).toBe('rl:search:user-1');
    expect(redis.evals[0]?.windowMs).toBe(WINDOW_MS);

    const info = await second.increment('user-1');
    expect(info.totalHits).toBe(32);
    expect(info.resetTime?.getTime() ?? 0).toBeGreaterThan(Date.now());
  });

  it('keeps limiters apart, so one account id does not spend another budget', async () => {
    const redis = new FakeRedis();
    const search = newStore('search', redis);
    const calls = newStore('calls', redis);

    await search.increment('user-1');
    const call = await calls.increment('user-1');

    expect(call.totalHits).toBe(1);
    expect(redis.counts.has('rl:search:user-1')).toBe(true);
    expect(redis.counts.has('rl:calls:user-1')).toBe(true);
  });

  it('gives a hit back and clears a key when asked', async () => {
    const redis = new FakeRedis();
    const store = newStore('search', redis);

    await store.increment('user-1');
    await store.increment('user-1');
    await store.decrement('user-1');
    expect((await store.increment('user-1')).totalHits).toBe(2);

    await store.resetKey('user-1');
    expect(redis.counts.has('rl:search:user-1')).toBe(false);
    expect((await store.increment('user-1')).totalHits).toBe(1);
  });

  it('falls back to this process when Redis fails, and stops retrying for a while', async () => {
    const redis = new FakeRedis();
    redis.down = true;
    const store = newStore('search', redis);

    const first = await store.increment('user-2');
    const second = await store.increment('user-2');
    const third = await store.increment('user-2');

    // Search stays available, and the fallback counts like the shared bucket.
    expect([first.totalHits, second.totalHits, third.totalHits]).toEqual([1, 2, 3]);
    expect(third.resetTime?.getTime() ?? 0).toBeGreaterThan(Date.now());

    // One failed attempt is enough: the rest of the cooldown costs no Redis hop.
    expect(redis.evals).toHaveLength(1);
    expect(redis.counts.size).toBe(0);

    // The fallback is per key, so a second account has its own count.
    expect((await store.increment('user-3')).totalHits).toBe(1);
  });

  it('uses Redis again once the cooldown has passed', async () => {
    const redis = new FakeRedis();
    redis.down = true;
    const store = newStore('search', redis);

    expect((await store.increment('user-4')).totalHits).toBe(1);

    // The cooldown is 5 s of wall clock, so push the store past it.
    redis.down = false;
    const realNow = Date.now;
    const later = realNow() + 6_000;
    Date.now = () => later;
    try {
      expect((await store.increment('user-4')).totalHits).toBe(1);
    } finally {
      Date.now = realNow;
    }

    expect(redis.evals).toHaveLength(2);
    expect(redis.counts.has('rl:search:user-4')).toBe(true);
  });
});
