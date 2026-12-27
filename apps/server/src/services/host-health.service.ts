import { readdirSync, statfsSync, statSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import type { HostHealthDTO, HostHealthStatus } from '@voidlink/shared';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { headBucket } from '../lib/storage';

const PROBE_TIMEOUT_MS = 2500;

export interface HostHealthConfig {
  diskPath: string;
  diskWarnPercent: number;
  backupDir: string;
  backupMaxAgeHours: number;
  livekitUrl: string | null;
  coturnHost: string | null;
  coturnPort: number;
}

export interface DiskReading {
  totalBytes: number;
  freeBytes: number;
}

export interface BackupReading {
  newestAt: string | null;
  ageHours: number | null;
}

export interface HostHealthDeps {
  now: () => Date;
  uptimeSeconds: () => number;
  pingDatabase: () => Promise<void>;
  pingStorage: () => Promise<void>;
  probeLivekit: (url: string) => Promise<boolean>;
  probeCoturn: (host: string, port: number) => Promise<boolean>;
  readDisk: (path: string) => DiskReading;
  readBackup: (dir: string, maxAgeHours: number, now: Date) => BackupReading;
  config: HostHealthConfig;
}

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 200);
}

/** Turns a ws:// or wss:// signaling URL into the HTTP(S) URL for a probe. */
export function healthUrlFromSignalUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    return url.toString();
  } catch {
    return null;
  }
}

/** Reads the host and port of the first turn:/turns: entry; null when absent. */
export function turnTarget(value: string | undefined): { host: string; port: number } | null {
  if (!value) return null;
  for (const part of value.split(',')) {
    const match = /^turns?:([^:?/]+)(?::(\d+))?/i.exec(part.trim());
    if (!match?.[1]) continue;
    const port = match[2] ? Number(match[2]) : 3478;
    return { host: match[1], port: port >= 1 && port <= 65535 ? port : 3478 };
  }
  return null;
}

/** Reads filesystem totals with statfs; the container root is the default path. */
export function readDisk(path: string): DiskReading {
  const stats = statfsSync(path);
  // Some filesystems report bfree instead of bavail; bavail is what non-root writes can use.
  const freeBlocks = stats.bavail > 0 ? stats.bavail : stats.bfree;
  return {
    totalBytes: stats.blocks * stats.bsize,
    freeBytes: Math.max(0, freeBlocks * stats.bsize),
  };
}

/** Finds the newest voidlink-db-*.dump in a folder and its age. */
export function readBackup(dir: string, _maxAgeHours: number, now: Date): BackupReading {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return { newestAt: null, ageHours: null };
  }
  let newestMs = 0;
  for (const name of names) {
    if (!/^voidlink-db-.*\.dump$/.test(name)) continue;
    try {
      const stats = statSync(join(dir, name));
      if (stats.isFile() && stats.mtimeMs > newestMs) newestMs = stats.mtimeMs;
    } catch {
      // A file removed while we scan is simply skipped.
    }
  }
  if (newestMs === 0) return { newestAt: null, ageHours: null };
  const newestAt = new Date(newestMs);
  const ageHours =
    Math.max(0, Math.round(((now.getTime() - newestAt.getTime()) / 3_600_000) * 10) / 10);
  return { newestAt: newestAt.toISOString(), ageHours };
}

async function timedCheck(fn: () => Promise<void>): Promise<{
  ok: boolean;
  latencyMs: number | null;
  error?: string;
}> {
  const began = performance.now();
  try {
    await fn();
    return { ok: true, latencyMs: Math.round(performance.now() - began) };
  } catch (error) {
    return { ok: false, latencyMs: Math.round(performance.now() - began), error: shortError(error) };
  }
}

async function probeLivekit(url: string): Promise<boolean> {
  const response = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  // LiveKit answers its root with a small HTTP page; only a server error is unhealthy.
  return response.status < 500;
}

function probeCoturn(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(PROBE_TIMEOUT_MS, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function defaultConfig(): HostHealthConfig {
  const turn = turnTarget(env.TURN_URL);
  return {
    diskPath: env.DISK_PATH,
    diskWarnPercent: env.DISK_WARN_PERCENT,
    backupDir: env.BACKUP_DIR,
    backupMaxAgeHours: env.BACKUP_MAX_AGE_HOURS,
    livekitUrl: env.LIVEKIT_HEALTH_URL ?? healthUrlFromSignalUrl(env.LIVEKIT_URL),
    coturnHost: env.COTURN_HEALTH_HOST ?? turn?.host ?? null,
    coturnPort: env.COTURN_HEALTH_PORT,
  };
}

async function probeService(
  target: { url: string } | { host: string; port: number } | null,
  livekit: (url: string) => Promise<boolean>,
  coturn: (host: string, port: number) => Promise<boolean>,
): Promise<{ configured: boolean; ok: boolean | null; latencyMs: number | null; error?: string }> {
  if (!target) return { configured: false, ok: null, latencyMs: null };
  const began = performance.now();
  try {
    const ok =
      'url' in target
        ? await livekit(target.url)
        : await coturn(target.host, target.port);
    return {
      configured: true,
      ok,
      latencyMs: Math.round(performance.now() - began),
      ...(ok ? {} : { error: 'No answer from the service' }),
    };
  } catch (error) {
    return {
      configured: true,
      ok: false,
      latencyMs: Math.round(performance.now() - began),
      error: shortError(error),
    };
  }
}

/**
 * Builds the admin host health report. Checks run in parallel and never throw:
 * a failed probe becomes a failed check in the answer. Disk at or above the
 * warn threshold, a missing/stale backup, or a configured call service that
 * does not answer makes the overall status `warn`; a failed database or media
 * store makes it `down`.
 */
export async function hostHealth(overrides: Partial<HostHealthDeps> = {}): Promise<HostHealthDTO> {
  const config = { ...defaultConfig(), ...(overrides.config ?? {}) };
  const now = overrides.now?.() ?? new Date();
  const uptimeSeconds = Math.round(overrides.uptimeSeconds?.() ?? process.uptime());
  const pingDatabase = overrides.pingDatabase ?? (() => prisma.$queryRaw`SELECT 1`.then(() => {}));
  const pingStorage = overrides.pingStorage ?? headBucket;
  const probeLk = overrides.probeLivekit ?? probeLivekit;
  const probeTurn = overrides.probeCoturn ?? probeCoturn;
  const diskReader = overrides.readDisk ?? readDisk;
  const backupReader = overrides.readBackup ?? readBackup;

  const livekitTarget = config.livekitUrl ? { url: config.livekitUrl } : null;
  const coturnTarget = config.coturnHost
    ? { host: config.coturnHost, port: config.coturnPort }
    : null;

  const [database, storage, livekit, coturn] = await Promise.all([
    timedCheck(pingDatabase),
    timedCheck(pingStorage),
    probeService(livekitTarget, probeLk, probeTurn),
    probeService(coturnTarget, probeLk, probeTurn),
  ]);

  let disk: HostHealthDTO['disk'];
  try {
    const reading = diskReader(config.diskPath);
    const totalBytes = Math.max(0, reading.totalBytes);
    const freeBytes = Math.min(totalBytes, Math.max(0, reading.freeBytes));
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedPercent =
      totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;
    disk = {
      ok: usedPercent < config.diskWarnPercent,
      path: config.diskPath,
      totalBytes,
      usedBytes,
      freeBytes,
      usedPercent,
      warnAtPercent: config.diskWarnPercent,
    };
  } catch {
    disk = {
      ok: false,
      path: config.diskPath,
      totalBytes: 0,
      usedBytes: 0,
      freeBytes: 0,
      usedPercent: 0,
      warnAtPercent: config.diskWarnPercent,
    };
  }

  let backup: HostHealthDTO['backup'];
  try {
    const reading = backupReader(config.backupDir, config.backupMaxAgeHours, now);
    backup = {
      ok: reading.ageHours !== null && reading.ageHours <= config.backupMaxAgeHours,
      dir: config.backupDir,
      newestAt: reading.newestAt,
      ageHours: reading.ageHours,
      maxAgeHours: config.backupMaxAgeHours,
    };
  } catch {
    backup = {
      ok: false,
      dir: config.backupDir,
      newestAt: null,
      ageHours: null,
      maxAgeHours: config.backupMaxAgeHours,
    };
  }

  const down = !database.ok || !storage.ok;
  const warn =
    !disk.ok ||
    !backup.ok ||
    (livekit.configured && livekit.ok === false) ||
    (coturn.configured && coturn.ok === false);
  const status: HostHealthStatus = down ? 'down' : warn ? 'warn' : 'ok';

  return {
    status,
    checkedAt: now.toISOString(),
    api: { ok: true, uptimeSeconds },
    database,
    storage,
    livekit,
    coturn,
    disk,
    backup,
  };
}
