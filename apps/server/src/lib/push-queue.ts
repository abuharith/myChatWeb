import { logger } from './logger';

/**
 * A small in-process queue for push work. A send or a call end only adds a job
 * and answers at once, so a slow push service never makes a person wait. Jobs
 * run a few at a time, each attempt has a deadline, and a job that throws is
 * tried again after a short delay.
 *
 * The queue is not shared between processes and is not saved to disk: a restart
 * drops the pushes that are still waiting. Push is best effort, and the message
 * itself is already stored and sent over the socket.
 */
export interface PushQueueOptions {
  /** Jobs that may run at the same time. */
  concurrency?: number;
  /** Jobs waiting for a worker; new jobs are dropped above this. */
  maxPending?: number;
  /** Deadline for one attempt of a job. */
  jobTimeoutMs?: number;
  /** Attempts for a job that throws. */
  attempts?: number;
  /** Delays between attempts. */
  retryDelaysMs?: number[];
}

export interface PushJobOptions {
  /** Short name for log lines. */
  label: string;
  attempts?: number;
  retryDelaysMs?: number[];
  timeoutMs?: number;
}

interface QueueTask {
  label: string;
  run: () => Promise<unknown>;
  attempts: number;
  retryDelaysMs: number[];
  timeoutMs: number;
}

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_MAX_PENDING = 500;
const DEFAULT_JOB_TIMEOUT_MS = 30_000;
const DEFAULT_ATTEMPTS = 2;
const DEFAULT_RETRY_DELAYS_MS = [500, 2_000];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Rejects with `message` when `promise` does not settle within `ms`. */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message = 'push job timed out',
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export class PushQueue {
  private readonly waiting: QueueTask[] = [];
  private readonly idleWaiters: Array<() => void> = [];
  private active = 0;

  private readonly concurrency: number;
  private readonly maxPending: number;
  private readonly jobTimeoutMs: number;
  private readonly attempts: number;
  private readonly retryDelaysMs: number[];

  constructor(options: PushQueueOptions = {}) {
    this.concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
    this.maxPending = Math.max(1, options.maxPending ?? DEFAULT_MAX_PENDING);
    this.jobTimeoutMs = Math.max(1, options.jobTimeoutMs ?? DEFAULT_JOB_TIMEOUT_MS);
    this.attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  }

  /**
   * Adds a job and returns at once. Returns false when the queue is full; the
   * caller has nothing to undo, because a dropped push is not an error.
   */
  enqueue(run: () => Promise<unknown>, options: PushJobOptions): boolean {
    if (this.waiting.length >= this.maxPending) {
      logger.warn('push queue full; dropping job', {
        label: options.label,
        maxPending: this.maxPending,
      });
      return false;
    }
    this.waiting.push({
      label: options.label,
      run,
      attempts: Math.max(1, options.attempts ?? this.attempts),
      retryDelaysMs: options.retryDelaysMs ?? this.retryDelaysMs,
      timeoutMs: Math.max(1, options.timeoutMs ?? this.jobTimeoutMs),
    });
    this.pump();
    return true;
  }

  /** Jobs that are waiting or running. */
  get size(): number {
    return this.waiting.length + this.active;
  }

  /** Resolves when no job is waiting and none is running. For tests. */
  onIdle(): Promise<void> {
    if (this.active === 0 && this.waiting.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    while (this.active < this.concurrency && this.waiting.length > 0) {
      const task = this.waiting.shift();
      if (!task) break;
      this.active += 1;
      void this.run(task).finally(() => {
        this.active -= 1;
        this.pump();
        if (this.active === 0 && this.waiting.length === 0) {
          for (const resolve of this.idleWaiters.splice(0)) resolve();
        }
      });
    }
  }

  private async run(task: QueueTask): Promise<void> {
    for (let attempt = 1; attempt <= task.attempts; attempt += 1) {
      try {
        await withTimeout(task.run(), task.timeoutMs);
        return;
      } catch (error) {
        if (attempt >= task.attempts) {
          logger.warn('push job failed', {
            label: task.label,
            attempts: attempt,
            error: errorText(error),
          });
          return;
        }
        const delay = task.retryDelaysMs[attempt - 1] ?? task.retryDelaysMs.at(-1) ?? 0;
        await sleep(delay);
      }
    }
  }
}

/** The queue shared by message and missed-call pushes. */
export const pushQueue = new PushQueue();
