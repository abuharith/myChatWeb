import type { Request, Response } from 'express';
import {
  editMessageSchema,
  forwardMessageSchema,
  messageSearchQuerySchema,
  pinMessageSchema,
  reactionEmojiSchema,
  reactionToggleSchema,
  starMessageSchema,
  starredQuerySchema,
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

export async function forwardMessage(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = forwardMessageSchema.parse(req.body ?? {});
  const result = await messageService.forward(
    req.auth.userId,
    req.params.id ?? '',
    input.conversationIds,
  );
  res.json({ data: result });
}

export async function editMessage(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = editMessageSchema.parse(req.body ?? {});
  const message = await messageService.edit(req.auth.userId, req.params.id ?? '', input.body);
  res.json({ data: { message } });
}

export async function pinMessage(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = pinMessageSchema.parse(req.body ?? {});
  const message = await messageService.pin(
    req.auth.userId,
    req.params.id ?? '',
    input.pinned,
  );
  res.json({ data: { message } });
}

export async function restoreMessage(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const message = await messageService.restore(req.auth.userId, req.params.id ?? '');
  res.json({ data: { message } });
}

export async function listPinned(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const result = await messageService.listPinned(req.auth.userId, req.params.id ?? '');
  res.json({ data: result });
}

export async function starMessage(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = starMessageSchema.parse(req.body ?? {});
  const message = await messageService.star(
    req.auth.userId,
    req.params.id ?? '',
    input.starred,
  );
  res.json({ data: { message } });
}

export async function listStarred(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const query = starredQuerySchema.parse(req.query);
  const page = await messageService.listStarred(req.auth.userId, query);
  res.json({ data: page });
}

export async function removeLinkPreview(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const message = await messageService.removeLinkPreview(req.auth.userId, req.params.id ?? '');
  res.json({ data: { message } });
}

/** Reveals one blocked sender's message to the blocker who tapped it. */
export async function revealMessage(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const message = await messageService.reveal(req.auth.userId, req.params.id ?? '');
  res.json({ data: { message } });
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
