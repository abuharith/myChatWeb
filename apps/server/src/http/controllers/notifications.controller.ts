import type { Request, Response } from 'express';
import { unauthorized } from '../../lib/errors';
import * as notificationService from '../../services/notification.service';

export async function list(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const feed = await notificationService.feed(req.auth.userId);
  res.json({ data: feed });
}

export async function markRead(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const feed = await notificationService.markAllRead(req.auth.userId);
  res.json({ data: feed });
}
