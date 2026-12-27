import type { Request, Response } from 'express';
import {
  adminReportQuerySchema,
  moderationActionSchema,
  type ModerationActionInput,
} from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as adminService from '../../services/admin.service';
import { hostHealth } from '../../services/host-health.service';

export async function reports(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const query = adminReportQuerySchema.parse(req.query);
  res.json({ data: { reports: await adminService.reports(query) } });
}

export async function dismiss(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = moderationActionSchema.parse(req.body ?? {}) as ModerationActionInput;
  const report = await adminService.dismiss(req.auth.userId, req.params.id ?? '', input);
  res.json({ data: { report } });
}

export async function warn(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = moderationActionSchema.parse(req.body ?? {}) as ModerationActionInput;
  const report = await adminService.warn(req.auth.userId, req.params.id ?? '', input);
  res.json({ data: { report } });
}

export async function ban(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = moderationActionSchema.parse(req.body ?? {}) as ModerationActionInput;
  const report = await adminService.ban(req.auth.userId, req.params.id ?? '', input);
  res.json({ data: { report } });
}

export async function newRecoveryCode(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const data = await adminService.issueRecoveryCode(req.auth.userId, req.params.username ?? '');
  res.json({ data });
}

export async function user(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { lookup: await adminService.lookup(req.params.username ?? '') } });
}

export async function stats(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { stats: await adminService.stats() } });
}

/** Read-only host checks for the admin health card; changes nothing. */
export async function health(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { health: await hostHealth() } });
}
