import { describe, expect, it } from 'vitest';
import {
  healthUrlFromSignalUrl,
  hostHealth,
  turnTarget,
  type HostHealthDeps,
} from '../src/services/host-health.service';

const now = new Date('2026-12-27T12:00:00.000Z');

function deps(overrides: Partial<HostHealthDeps> = {}): Partial<HostHealthDeps> {
  return {
    now: () => now,
    uptimeSeconds: () => 7200,
    pingDatabase: async () => {},
    pingStorage: async () => {},
    probeLivekit: async () => true,
    probeCoturn: async () => true,
    readDisk: () => ({ totalBytes: 1000, freeBytes: 500 }),
    readBackup: () => ({ newestAt: '2026-12-27T03:15:00.000Z', ageHours: 8 }),
    config: {
      diskPath: '/',
      diskWarnPercent: 85,
      backupDir: 'backups',
      backupMaxAgeHours: 48,
      livekitUrl: 'http://livekit:7880',
      coturnHost: 'coturn',
      coturnPort: 3478,
    },
    ...overrides,
  };
}

describe('host health', () => {
  it('reports ok when every check passes', async () => {
    const health = await hostHealth(deps());
    expect(health.status).toBe('ok');
    expect(health.api).toEqual({ ok: true, uptimeSeconds: 7200 });
    expect(health.database).toEqual({ ok: true, latencyMs: expect.any(Number) });
    expect(health.disk.usedPercent).toBe(50);
    expect(health.disk.ok).toBe(true);
    expect(health.backup.ok).toBe(true);
    expect(health.livekit).toMatchObject({ configured: true, ok: true });
    expect(health.coturn).toMatchObject({ configured: true, ok: true });
  });

  it('warns at 85% disk but not at 84.9%', async () => {
    const atThreshold = await hostHealth(
      deps({ readDisk: () => ({ totalBytes: 1000, freeBytes: 150 }) }),
    );
    expect(atThreshold.disk.usedPercent).toBe(85);
    expect(atThreshold.disk.ok).toBe(false);
    expect(atThreshold.status).toBe('warn');

    const below = await hostHealth(
      deps({ readDisk: () => ({ totalBytes: 1000, freeBytes: 151 }) }),
    );
    expect(below.disk.usedPercent).toBe(84.9);
    expect(below.disk.ok).toBe(true);
    expect(below.status).toBe('ok');
  });

  it('warns when the newest backup is missing or older than 48 hours', async () => {
    const stale = await hostHealth(
      deps({ readBackup: () => ({ newestAt: '2026-12-24T03:15:00.000Z', ageHours: 72 }) }),
    );
    expect(stale.backup.ok).toBe(false);
    expect(stale.status).toBe('warn');

    const missing = await hostHealth(deps({ readBackup: () => ({ newestAt: null, ageHours: null }) }));
    expect(missing.backup.ok).toBe(false);
    expect(missing.backup.newestAt).toBeNull();
    expect(missing.status).toBe('warn');

    const edge = await hostHealth(
      deps({ readBackup: () => ({ newestAt: '2026-12-25T12:00:00.000Z', ageHours: 48 }) }),
    );
    expect(edge.backup.ok).toBe(true);
  });

  it('reports down when the database or storage fails', async () => {
    const noDb = await hostHealth(
      deps({ pingDatabase: async () => Promise.reject(new Error('connection refused')) }),
    );
    expect(noDb.status).toBe('down');
    expect(noDb.database.ok).toBe(false);
    expect(noDb.database.error).toBe('connection refused');

    const noStorage = await hostHealth(
      deps({ pingStorage: async () => Promise.reject(new Error('NoSuchBucket')) }),
    );
    expect(noStorage.status).toBe('down');
    expect(noStorage.storage.ok).toBe(false);
    expect(noStorage.storage.error).toBe('NoSuchBucket');
  });

  it('treats unconfigured call services as off, not failed, and warns when configured ones fail', async () => {
    const off = await hostHealth(
      deps({
        config: {
          diskPath: '/',
          diskWarnPercent: 85,
          backupDir: 'backups',
          backupMaxAgeHours: 48,
          livekitUrl: null,
          coturnHost: null,
          coturnPort: 3478,
        },
      }),
    );
    expect(off.livekit).toEqual({ configured: false, ok: null, latencyMs: null });
    expect(off.coturn).toEqual({ configured: false, ok: null, latencyMs: null });
    expect(off.status).toBe('ok');

    const livekitDown = await hostHealth(deps({ probeLivekit: async () => false }));
    expect(livekitDown.livekit.ok).toBe(false);
    expect(livekitDown.status).toBe('warn');

    const coturnThrows = await hostHealth(
      deps({ probeCoturn: async () => Promise.reject(new Error('timed out')) }),
    );
    expect(coturnThrows.coturn).toMatchObject({ ok: false, error: 'timed out' });
    expect(coturnThrows.status).toBe('warn');
  });

  it('turns signaling URLs and TURN URLs into probe targets', () => {
    expect(healthUrlFromSignalUrl('wss://host.tailnet.ts.net:7443')).toBe(
      'https://host.tailnet.ts.net:7443/',
    );
    expect(healthUrlFromSignalUrl('ws://127.0.0.1:7880')).toBe('http://127.0.0.1:7880/');
    expect(healthUrlFromSignalUrl(undefined)).toBeNull();
    expect(turnTarget('turn:host.tailnet.ts.net:3478?transport=udp')).toEqual({
      host: 'host.tailnet.ts.net',
      port: 3478,
    });
    expect(turnTarget('turns:turn.example:5349')).toEqual({ host: 'turn.example', port: 5349 });
    expect(turnTarget('stun:stun.example')).toBeNull();
    expect(turnTarget(undefined)).toBeNull();
  });
});
