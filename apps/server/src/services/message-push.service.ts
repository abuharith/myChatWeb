import type { CallKind, MessageDTO, PushPayload } from '@voidlink/shared';
import { logger } from '../lib/logger';
import { mentionedUsernames } from '../lib/mentions';
import { prisma } from '../lib/prisma';
import { pushQueue } from '../lib/push-queue';
import { socketsOnline } from '../lib/realtime';
import * as pushRepo from '../repositories/push.repo';
import { findUsernamesByIds } from '../repositories/users.repo';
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
  /** Recipients who were mentioned, whether or not a tab is open. */
  mentioned: number;
  /** Recipients who turned push off. */
  muted: number;
  /** Recipients whose every device is inside its quiet hours. */
  quiet: number;
  sent: number;
  failed: number;
  removed: number;
}

function emptySummary(): MessagePushSummary {
  return { offline: 0, mentioned: 0, muted: 0, quiet: 0, sent: 0, failed: 0, removed: 0 };
}

/** The short line a message shows; encrypted and view-once text stays private. */
function previewOf(message: MessageDTO): string {
  const attachmentLabel = ATTACHMENT_LABELS[message.type];
  if (attachmentLabel) return attachmentLabel;
  if (message.encrypted || message.viewOnce) return 'Sent a message';
  return (message.body ?? '').trim().slice(0, PREVIEW_LIMIT) || 'Sent a message';
}

/** A notification click opens the conversation it came from. */
function conversationUrl(conversationId: string): string {
  return `/?conversation=${encodeURIComponent(conversationId)}`;
}

/**
 * The notification a new message shows. The body never leaks a text the sender
 * chose to encrypt, and a view-once message keeps its content in the app.
 */
export function payloadFor(
  message: MessageDTO,
  options: { mentioned?: boolean } = {},
): PushPayload {
  const preview = previewOf(message);
  return {
    title: message.sender?.displayName ?? 'VoidLink',
    body: options.mentioned ? `Mentioned you: ${preview}` : preview,
    url: conversationUrl(message.conversationId),
    // One conversation replaces its own older notification instead of stacking.
    tag: `conversation:${message.conversationId}`,
  };
}

/**
 * Accounts mentioned in a message, limited to the people in that conversation
 * so a stray `@name` can never alert a stranger. Only readable text is parsed.
 */
async function mentionedIds(
  message: MessageDTO,
  candidates: string[],
): Promise<Set<string>> {
  if (message.type !== 'TEXT' || message.encrypted || message.viewOnce) return new Set();
  const names = new Set(mentionedUsernames(message.body));
  if (names.size === 0) return new Set();

  const rows = await findUsernamesByIds(candidates);
  return new Set(
    rows.filter((row) => names.has(row.username.toLowerCase())).map((row) => row.id),
  );
}

/**
 * Sends one payload to the devices of each account that still has push on. The
 * quiet-hours window is read on each device's own clock, so a laptop in Berlin
 * cannot silence a phone in Tokyo. A recipient whose every device is inside the
 * window is counted and skipped, not queued: a notification read hours later
 * says nothing useful about a message or a call.
 */
async function deliver(
  userIds: string[],
  payload: PushPayload,
  summary: MessagePushSummary,
): Promise<void> {
  // Accounts are handled side by side, so one stalled device does not hold the
  // pushes for the other accounts.
  const outcomes = await Promise.all(
    userIds.map(async (userId) => {
      const plan = await pushRepo.deliveryPlan(userId, new Date());
      if (plan.muted) return { kind: 'muted' as const };
      if (plan.allowed.length === 0) {
        return { kind: 'quiet' as const, quiet: plan.quiet };
      }
      // The switch and quiet hours were just read here, so the send uses these rows.
      const result = await pushService.sendToSubscriptions(plan.allowed, payload);
      return { kind: 'sent' as const, result };
    }),
  );
  for (const outcome of outcomes) {
    if (outcome.kind === 'muted') {
      summary.muted += 1;
    } else if (outcome.kind === 'quiet') {
      if (outcome.quiet > 0) summary.quiet += 1;
    } else {
      summary.sent += outcome.result.sent;
      summary.failed += outcome.result.failed;
      summary.removed += outcome.result.removed;
    }
  }
}

/**
 * Pushes a new message to the recipients whose tabs are closed, plus every
 * mentioned account even when its tab is open: a mention is an alert, not a
 * copy of the chat. A recipient whose account has push off is counted and
 * skipped without a delivery attempt. Call logs are left to the missed-call
 * path.
 */
export async function pushNewMessage(
  message: MessageDTO,
  recipientIds: string[],
): Promise<MessagePushSummary> {
  const summary = emptySummary();

  const senderId = message.sender?.id;
  let recipients = [...new Set(recipientIds)].filter((id) => id !== senderId);
  if (recipients.length === 0 || message.type === 'CALL' || message.type === 'SYSTEM') {
    return summary;
  }
  if (!pushService.isEnabled()) return summary;

  // A blocker never gets a push for a message from the account they blocked.
  if (senderId) {
    const blockers = await prisma.block.findMany({
      where: { blockedId: senderId, blockerId: { in: recipients } },
      select: { blockerId: true },
    });
    if (blockers.length > 0) {
      const hidden = new Set(blockers.map((row) => row.blockerId));
      recipients = recipients.filter((id) => !hidden.has(id));
      if (recipients.length === 0) return summary;
    }
  }

  // A chat muted by this member stays quiet until its mute window ends.
  const mutedRows = await prisma.participant.findMany({
    where: {
      conversationId: message.conversationId,
      userId: { in: recipients },
      mutedUntil: { gt: new Date() },
    },
    select: { userId: true },
  });
  const mutedIds = new Set(mutedRows.map((row) => row.userId));
  const candidates = recipients.filter((id) => !mutedIds.has(id));
  if (candidates.length === 0) return summary;

  // The chat namespace sees every tab of the account, on every instance behind
  // the Redis adapter, so an open app never gets a second alert.
  const online = await socketsOnline(candidates);
  const offline = candidates.filter((id) => !online.has(id));
  summary.offline = offline.length;

  const mentioned = await mentionedIds(message, candidates);
  const mentionedTargets = candidates.filter((id) => mentioned.has(id));
  summary.mentioned = mentionedTargets.length;

  // A mentioned account is pushed once: with the mention wording when it is
  // online, and only the plain message when it is offline and not mentioned.
  const plainTargets = offline.filter((id) => !mentioned.has(id));
  if (plainTargets.length === 0 && mentionedTargets.length === 0) return summary;

  if (plainTargets.length > 0) {
    await deliver(plainTargets, payloadFor(message), summary);
  }
  if (mentionedTargets.length > 0) {
    await deliver(mentionedTargets, payloadFor(message, { mentioned: true }), summary);
  }

  if (summary.failed > 0) {
    logger.warn('message push partly failed', {
      conversationId: message.conversationId,
      offline: summary.offline,
      mentioned: summary.mentioned,
      quiet: summary.quiet,
      failed: summary.failed,
    });
  }
  return summary;
}

/**
 * A missed call reaches the callees whose tabs are closed. The caller may have
 * a tab open, so the caller is never a target. The tag is the call, so a
 * missed-call notice and a chat message do not replace one another.
 */
export async function pushMissedCall(input: {
  callId: string;
  conversationId: string;
  kind: CallKind;
  callerName: string;
  calleeIds: string[];
}): Promise<MessagePushSummary> {
  const summary = emptySummary();
  const candidates = [...new Set(input.calleeIds)];
  if (candidates.length === 0 || !pushService.isEnabled()) return summary;

  const online = await socketsOnline(candidates);
  const offline = candidates.filter((id) => !online.has(id));
  summary.offline = offline.length;
  if (offline.length === 0) return summary;

  const payload: PushPayload = {
    title: input.callerName,
    body: input.kind === 'VIDEO' ? 'Missed video call' : 'Missed call',
    url: conversationUrl(input.conversationId),
    tag: `call:${input.callId}`,
  };

  await deliver(offline, payload, summary);
  if (summary.failed > 0) {
    logger.warn('missed call push partly failed', {
      callId: input.callId,
      offline: summary.offline,
      quiet: summary.quiet,
      failed: summary.failed,
    });
  }
  return summary;
}

/**
 * Adds a new-message push to the queue and returns at once. The send route
 * answers as soon as the message is stored and emitted; push work, including
 * the database reads for quiet hours and muted chats, runs after the response.
 */
export function scheduleNewMessagePush(message: MessageDTO, recipientIds: string[]): void {
  pushQueue.enqueue(() => pushNewMessage(message, recipientIds), {
    label: 'message push',
  });
}

/** Adds a missed-call push to the queue and returns at once. */
export function scheduleMissedCallPush(input: {
  callId: string;
  conversationId: string;
  kind: CallKind;
  callerName: string;
  calleeIds: string[];
}): void {
  pushQueue.enqueue(() => pushMissedCall(input), {
    label: 'missed call push',
  });
}
