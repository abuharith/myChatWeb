import type { Request, Response } from 'express';
import type { UpdateProfileInput, UpdateSettingsInput } from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as settingsService from '../../services/settings.service';

/** The refresh cookie is scoped to /v1/auth, so the browser suite passes the token instead. */
function refreshTokenOf(req: Request): string | undefined {
  const cookie = (req.cookies as Record<string, string | undefined> | undefined)
    ?.voidlink_rt;
  if (cookie) return cookie;
  const header = req.headers['x-refresh-token'];
  return typeof header === 'string' ? header : undefined;
}

export async function get(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: await settingsService.get(req.auth.userId) });
}

export async function update(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = req.body as UpdateSettingsInput;
  res.json({ data: await settingsService.update(req.auth.userId, input) });
}

export async function updateProfile(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = req.body as UpdateProfileInput;
  res.json({ data: { user: await settingsService.updateProfile(req.auth.userId, input) } });
}

export async function sessions(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: await settingsService.sessions(req.auth.userId, refreshTokenOf(req)) });
}

export async function revokeSession(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  await settingsService.revokeSession(req.auth.userId, req.params.id ?? '');
  res.json({ data: { revoked: true } });
}

export async function revokeAllSessions(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const count = await settingsService.revokeAllSessions(req.auth.userId);
  res.json({ data: { revoked: true, count } });
}
