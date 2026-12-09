import Redis from 'ioredis';
import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import { env } from '../config/env';
import { logger } from './logger';

/**
 * Counts a hit and starts the window in one round trip, so two instances cannot
 * both read the old count and both allow the request.
 */
const INCREMENT_SCRIPT = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return {hits, redis.call('PTTL', KEYS[1])}
`;

const WARN_INTERVAL_MS = 60_000;
/** A request waits this long for Redis before it is counted locally instead. */
const COMMAND_TIMEOUT_MS = 750;
/** After a failure, skip Redis for this long so an outage costs no latency. */
const RETRY_COOLDOWN_MS = 5_000;

/**
 * Shared bucket for `express-rate-limit`, kept in Redis so every server instance
 * counts against one budget and a restart does not clear it. Keys live in their
 * own namespace per limiter, because the account id is the key for several of
 * them and they must not spend each other's budget.
 *
 * If Redis cannot be reached the counters fall back to this process, which keeps
 * search available and limits each instance on its own until Redis returns.
 */
export class RedisRateLimitStore implements Store {
  /** Counters are shared, so a key counted here also counts on every instance. */
  readonly localKeys = false;
  readonly prefix: string;

  private windowMs = 60_000;
  private readonly client: Redis;
  private readonly fallback = new Map<string, { hits: number; resetTime: number }>();
  private lastWarning = 0;
  /** Rejects when the connection cannot be used, so the caller can fall back. */
  private readyWait: Promise<void> | null = null;
  private redisDownUntil = 0;

  /** `client` lets a test supply a fake Redis; production always dials REDIS_URL. */
  constructor(namespace: string, client?: Redis) {
    this.prefix = `rl:${namespace}:`;
    this.client = client ?? new Redis(env.REDIS_URL ?? '', {
      // Fail fast instead of holding the request while Redis is away; the
      // fallback below takes over.
      connectTimeout: 2_000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.client.on('error', (error: Error) => this.warn(error));
  }

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    try {
      const [hits, ttl] = (await this.run((client) =>
        client.eval(INCREMENT_SCRIPT, 1, this.prefix + key, this.windowMs),
      )) as [number, number];
      const remaining = ttl > 0 ? ttl : this.windowMs;
      return { totalHits: Number(hits), resetTime: new Date(Date.now() + remaining) };
    } catch (error) {
      this.warn(error);
      return this.incrementLocally(key);
    }
  }

  async decrement(key: string) {
    try {
      await this.run((client) =>
        client.eval(
          `if redis.call('DECR', KEYS[1]) < 0 then return redis.call('DEL', KEYS[1]) end`,
          1,
          this.prefix + key,
        ),
      );
    } catch (error) {
      this.warn(error);
      const entry = this.fallback.get(key);
      if (entry) entry.hits = Math.max(0, entry.hits - 1);
    }
  }

  async resetKey(key: string) {
    this.fallback.delete(key);
    try {
      await this.run((client) => client.del(this.prefix + key));
    } catch (error) {
      this.warn(error);
    }
  }

  async shutdown() {
    this.client.disconnect();
  }

  /**
   * Runs one command against Redis. The offline queue is off, so the first
   * request after boot must wait for the connection instead of failing; a Redis
   * that never answers is abandoned after `COMMAND_TIMEOUT_MS`.
   */
  private async run<T>(command: (client: Redis) => Promise<T>): Promise<T> {
    if (Date.now() < this.redisDownUntil) throw new Error('redis cooling down after a failure');

    try {
      await this.whenReady();
      return await Promise.race([
        command(this.client),
        new Promise<T>((_resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error(`redis command timed out after ${COMMAND_TIMEOUT_MS}ms`)),
            COMMAND_TIMEOUT_MS,
          );
          timer.unref?.();
        }),
      ]);
    } catch (error) {
      // One failed attempt is enough: the next few seconds are served locally
      // rather than making every search wait for the same dead socket.
      this.redisDownUntil = Date.now() + RETRY_COOLDOWN_MS;
      throw error;
    }
  }

  private whenReady(): Promise<void> {
    if (this.client.status === 'ready') return Promise.resolve();
    if (this.readyWait) return this.readyWait;

    this.readyWait = new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.client.off('ready', onReady);
        this.client.off('end', onEnd);
        this.client.off('error', onError);
        this.readyWait = null;
        if (error) reject(error);
        else resolve();
      };
      const onReady = () => finish();
      const onEnd = () => finish(new Error('redis connection closed'));
      const onError = (error: Error) => finish(error);
      const timer = setTimeout(
        () => finish(new Error(`redis not ready after ${COMMAND_TIMEOUT_MS}ms`)),
        COMMAND_TIMEOUT_MS,
      );
      timer.unref?.();
      this.client.once('ready', onReady);
      this.client.once('end', onEnd);
      this.client.on('error', onError);
    });

    return this.readyWait;
  }

  /** Per-process stand-in used only while Redis is unreachable. */
  private incrementLocally(key: string): ClientRateLimitInfo {
    const now = Date.now();
    const entry = this.fallback.get(key);

    if (!entry || entry.resetTime <= now) {
      this.fallback.set(key, { hits: 1, resetTime: now + this.windowMs });
      if (this.fallback.size > 5000) {
        for (const [entryKey, value] of this.fallback) {
          if (value.resetTime <= now) this.fallback.delete(entryKey);
        }
      }
      return { totalHits: 1, resetTime: new Date(now + this.windowMs) };
    }

    entry.hits += 1;
    return { totalHits: entry.hits, resetTime: new Date(entry.resetTime) };
  }

  /** A dead Redis would otherwise log on every request. */
  private warn(error: unknown) {
    const now = Date.now();
    if (now - this.lastWarning < WARN_INTERVAL_MS) return;
    this.lastWarning = now;
    logger.warn('rate limit store using the local fallback', {
      prefix: this.prefix,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * A Redis-backed store when `REDIS_URL` is set, otherwise undefined so
 * `express-rate-limit` keeps its in-process store (tests and single-node dev).
 */
export function createRateLimitStore(namespace: string): Store | undefined {
  return env.REDIS_URL ? new RedisRateLimitStore(namespace) : undefined;
}
