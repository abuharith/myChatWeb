import type { Request, Response } from 'express';
import {
  messageSearchQuerySchema,
  reactionEmojiSchema,
  reactionToggleSchema,
} from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as messageService from '../../services/message.service';
import * as reactionService from '../../services/reaction.service';

export async function search(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const query = messageSearchQuerySchema.parse(req.query);
  const page = await messageService.search(req.auth.userId, query);
  res.json({ data: page });
}

export async function addReaction(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = reactionToggleSchema.parse({
    messageId: req.params.id ?? '',
    emoji: (req.body ?? {}).emoji,
  });
  const result = await reactionService.toggle(req.auth.userId, input.messageId, input.emoji);
  res.json({ data: { reactions: result.reactions } });
}

export async function removeReaction(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const emoji = reactionEmojiSchema.parse(req.params.emoji);
  const result = await reactionService.remove(req.auth.userId, req.params.id ?? '', emoji);
  res.json({ data: { reactions: result.reactions } });
}
