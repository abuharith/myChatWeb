import type { MessageDTO, PushPayload } from '@voidlink/shared';
import { logger } from '../lib/logger';
import { socketsOnline } from '../lib/realtime';
import * as pushRepo from '../repositories/push.repo';
import * as pushService from './push.service';

/** A phone lock screen gets a short line, not a whole paragraph. */
const PREVIEW_LIMIT = 140;

const ATTACHMENT_LABELS: Partial<Record<MessageDTO['type'], string>> = {
  IMAGE: 'Sent a photo',
  VIDEO: 'Sent a video',
  AUDIO: 'Sent an audio file',
  VOICE: 'Sent a voice note',
  FILE: 'Sent a file',
};

export interface MessagePushSummary {
  /** Recipients with no open tab, so a push was considered for each. */
  offline: number;
  /** Offline recipients who turned push off. */
  muted: number;
  sent: number;
  failed: number;
  removed: number;
}

/**
 * The notification a new message shows. The body never leaks a text the sender
 * chose to encrypt, and a view-once message keeps its content in the app.
 */
export function payloadFor(message: MessageDTO): PushPayload {
  const attachmentLabel = ATTACHMENT_LABELS[message.type];
  const text =
    message.encrypted || message.viewOnce
      ? 'Sent a message'
      : (message.body ?? '').trim().slice(0, PREVIEW_LIMIT) || 'Sent a message';

  return {
    title: message.sender?.displayName ?? 'VoidLink',
    body: attachmentLabel ?? text,
    url: '/',
    // One conversation replaces its own older notification instead of stacking.
    tag: `conversation:${message.conversationId}`,
  };
}

/**
 * Pushes a new message to the recipients whose tabs are closed. A recipient
 * whose account has push off is counted and skipped without a delivery attempt.
 * Call logs are left to the missed-call notification path.
 */
export async function pushNewMessage(
  message: MessageDTO,
  recipientIds: string[],
): Promise<MessagePushSummary> {
  const summary: MessagePushSummary = {
    offline: 0,
    muted: 0,
    sent: 0,
    failed: 0,
    removed: 0,
  };

  const senderId = message.sender?.id;
  const candidates = [...new Set(recipientIds)].filter((id) => id !== senderId);
  if (candidates.length === 0 || message.type === 'CALL') return summary;
  if (!pushService.isEnabled()) return summary;

  // The chat namespace sees every tab of the account, on every instance behind
  // the Redis adapter, so an open app never gets a second alert.
  const online = await socketsOnline(candidates);
  const offline = candidates.filter((id) => !online.has(id));
  summary.offline = offline.length;
  if (offline.length === 0) return summary;

  const payload = payloadFor(message);
  for (const userId of offline) {
    if (!(await pushRepo.pushEnabled(userId))) {
      summary.muted += 1;
      continue;
    }
    // The switch was just read here, so `sendToUser` need not read it again.
    const result = await pushService.sendToUser(userId, payload, { ignoreSettings: true });
    summary.sent += result.sent;
    summary.failed += result.failed;
    summary.removed += result.removed;
  }

  if (summary.failed > 0) {
    logger.warn('message push partly failed', {
      conversationId: message.conversationId,
      offline: summary.offline,
      failed: summary.failed,
    });
  }
  return summary;
}
