import type Redis from 'ioredis';

/** Stands in for Redis so the rate limit store runs with no server. */
export class FakeRedis {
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
      entry = { hits: 0, expiresAt: now + (windowMs ?? 60_000) };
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

export const asClient = (fake: FakeRedis) => fake as unknown as Redis;
