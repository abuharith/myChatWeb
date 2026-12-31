import { env } from '../config/env';

type Level = 'debug' | 'info' | 'warn' | 'error';

const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Meta keys whose values must never reach the log. */
const SENSITIVE_KEY =
  /(password|passwd|secret|token|authorization|cookie|recovery|credential|apikey|api_key|privatekey|private_key|sessionid|session_id|invite)/i;

const MAX_DEPTH = 6;

function scrubString(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(
      /([?&](?:token|access_token|refresh_token|key|sig|signature|code|invite|x-amz-signature|x-amz-credential|x-amz-security-token)=)[^&\s"']+/gi,
      '$1[redacted]',
    );
}

/**
 * Removes secrets from a log value before it is serialized. Sensitive keys are
 * replaced in full, strings lose bearer tokens and signed URL query tokens,
 * errors keep their message with the same string scrub, and deep or circular
 * objects are cut instead of crashing the logger.
 */
export function scrub(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return scrubString(value);
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubString(value.message),
      ...(value.stack ? { stack: scrubString(value.stack) } : {}),
    };
  }
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => scrub(item, depth + 1, seen));
  }
  if (value instanceof Date) return value.toISOString();

  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : scrub(item, depth + 1, seen);
  }
  return out;
}

function write(level: Level, message: string, meta?: Record<string, unknown>) {
  if (ORDER[level] < ORDER[env.LOG_LEVEL]) return;
  const safeMeta = (scrub(meta ?? {}) ?? {}) as Record<string, unknown>;
  const line = {
    level,
    time: new Date().toISOString(),
    message: scrubString(message),
    ...safeMeta,
  };
  const serialized = JSON.stringify(line);
  if (level === 'error') console.error(serialized);
  else if (level === 'warn') console.warn(serialized);
  else console.log(serialized);
}

export const logger = {
  debug: (message: string, meta?: Record<string, unknown>) => write('debug', message, meta),
  info: (message: string, meta?: Record<string, unknown>) => write('info', message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => write('warn', message, meta),
  error: (message: string, meta?: Record<string, unknown>) => write('error', message, meta),
};
