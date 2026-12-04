import type { Request, Response } from 'express';
import { messageSearchQuerySchema } from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as messageService from '../../services/message.service';

export async function search(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const query = messageSearchQuerySchema.parse(req.query);
  const page = await messageService.search(req.auth.userId, query);
  res.json({ data: page });
}
