import type { MessageDTO, ReplyPreviewDTO } from '@voidlink/shared';

/** Short text shown for the quoted original, which may be deleted or have no body. */
export function replyBodyPreview(reply: {
  body: string | null;
  type: MessageDTO['type'];
  deleted: boolean;
}): string {
  if (reply.deleted) return 'This message was deleted';
  if (reply.body) return reply.body;
  if (reply.type === 'CALL') return 'Call';
  return 'Attachment';
}

export function replyAuthorName(reply: ReplyPreviewDTO): string {
  return reply.senderName ?? 'Unknown';
}
