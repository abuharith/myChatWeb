import { describe, expect, it } from 'vitest';
import { scrub } from '../src/lib/logger';

describe('log scrubbing', () => {
  it('redacts sensitive keys and keeps harmless metadata', () => {
    const cleaned = scrub({
      userId: 'u1',
      password: 'hunter2',
      authorization: 'Bearer abc.def.ghi',
      cookie: 'voidlink_rt=secret',
      recoveryCode: 'ABCD-EFGH-JKLM-NPQR',
      inviteCode: 'SIGNUP-INVITE-CODE',
      nested: { accessToken: 'tok', apiKey: 'key', ok: true },
      error: new Error('failed with Bearer top.secret.token'),
    }) as Record<string, unknown>;
    expect(cleaned.userId).toBe('u1');
    expect(cleaned.password).toBe('[redacted]');
    expect(cleaned.authorization).toBe('[redacted]');
    expect(cleaned.cookie).toBe('[redacted]');
    expect(cleaned.recoveryCode).toBe('[redacted]');
    expect(cleaned.inviteCode).toBe('[redacted]');
    const nested = cleaned.nested as Record<string, unknown>;
    expect(nested.accessToken).toBe('[redacted]');
    expect(nested.apiKey).toBe('[redacted]');
    expect(nested.ok).toBe(true);
    const error = cleaned.error as { message: string; stack?: string };
    expect(error.message).toBe('failed with Bearer [redacted]');
    expect(error.stack ?? '').not.toContain('top.secret.token');
  });

  it('scrubs bearer and signed URL tokens inside strings', () => {
    expect(scrub('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig')).toBe(
      'Authorization: Bearer [redacted]',
    );
    expect(scrub('GET /v1/media/x?token=abc123&variant=full')).toBe(
      'GET /v1/media/x?token=[redacted]&variant=full',
    );
    expect(scrub('https://host/x?X-Amz-Signature=deadbeef&token=xyz')).toBe(
      'https://host/x?X-Amz-Signature=[redacted]&token=[redacted]',
    );
    expect(scrub('url ?sig=secret&key=value')).toBe('url ?sig=[redacted]&key=[redacted]');
    expect(scrub('https://host/?invite=SECRET123')).toBe('https://host/?invite=[redacted]');
  });

  it('stops on circular and very deep values', () => {
    const circular: Record<string, unknown> = { name: 'node' };
    circular.self = circular;
    expect(scrub(circular)).toEqual({ name: 'node', self: '[circular]' });

    let deep: Record<string, unknown> = { leaf: 'value' };
    for (let index = 0; index < 10; index += 1) deep = { child: deep };
    const cleaned = scrub(deep);
    expect(JSON.stringify(cleaned)).toContain('[truncated]');
  });
});
