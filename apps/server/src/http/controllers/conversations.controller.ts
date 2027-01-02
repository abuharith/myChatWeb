import type { Request, Response } from 'express';
import {
  archiveConversationSchema,
  conversationUnreadSchema,
  createConversationSchema,
  deleteMessageSchema,
  messageQuerySchema,
  pinConversationSchema,
  receiptSchema,
  sendMessageSchema,
} from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as conversationService from '../../services/conversation.service';
import * as messageService from '../../services/message.service';

export async function list(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const archived = req.query.archived === '1' || req.query.archived === 'true';
  const conversations = await conversationService.list(req.auth.userId, archived);
  res.json({ data: { conversations } });
}

export async function setUnread(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = conversationUnreadSchema.parse(req.body ?? {});
  const conversation = await conversationService.setUnread(
    req.auth.userId,
    req.params.id ?? '',
    input.unread,
  );
  res.json({ data: { conversation } });
}

export async function setPinned(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = pinConversationSchema.parse(req.body ?? {});
  const conversation = await conversationService.setPinned(
    req.auth.userId,
    req.params.id ?? '',
    input.pinned,
  );
  res.json({ data: { conversation } });
}

export async function setArchived(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = archiveConversationSchema.parse(req.body ?? {});
  const conversation = await conversationService.setArchived(
    req.auth.userId,
    req.params.id ?? '',
    input.archived,
  );
  res.json({ data: { conversation } });
}

export async function openSaved(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const { conversation, created } = await conversationService.openSaved(req.auth.userId);
  if (created) await conversationService.announce(conversation);
  res.status(created ? 201 : 200).json({ data: { conversation } });
}

export async function create(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = createConversationSchema.parse(req.body);
  const { conversation, created } = await conversationService.create(req.auth.userId, input);
  if (created) await conversationService.announce(conversation);
  res.status(created ? 201 : 200).json({ data: { conversation } });
}

export async function messages(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const query = messageQuerySchema.parse(req.query);
  const page = await conversationService.messages(
    req.auth.userId,
    req.params.id ?? '',
    query,
  );
  res.json({ data: page });
}

export async function markRead(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = receiptSchema.partial().parse({
    conversationId: req.params.id,
    ...req.body,
  });
  const result = await conversationService.read(
    req.auth.userId,
    req.params.id ?? '',
    input.messageIds,
  );
  res.json({ data: result });
}

export async function deleteMessage(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = deleteMessageSchema.parse(req.body ?? {});
  const result = await messageService.remove(req.auth.userId, req.params.id ?? '', input);
  res.json({ data: result });
}

export async function sendMessage(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = sendMessageSchema.parse({
    conversationId: req.params.id,
    ...req.body,
  });
  const result = await messageService.send(req.auth.userId, input);
  res.status(result.duplicate ? 200 : 201).json({ data: { message: result.message } });
}
