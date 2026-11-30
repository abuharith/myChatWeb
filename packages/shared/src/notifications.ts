import type { CallKind } from './calls';

/**
 * Call notifications are intentionally tiny: the Calls ledger already stores
 * the call itself, so a notification only says "this one needs your attention".
 */
export type CallNotificationOutcome = 'MISSED' | 'DECLINED';

export interface CallNotificationDTO {
  id: string;
  callId: string;
  conversationId: string;
  kind: CallKind;
  /** A ring-out is `MISSED`; a refusal is `DECLINED`. */
  outcome: CallNotificationOutcome;
  /** The caller on a miss, the person who refused on a decline. */
  from: {
    id: string;
    displayName: string;
    avatarUrl: string | null;
  };
  createdAt: string;
  readAt: string | null;
}

export interface NotificationFeedDTO {
  notifications: CallNotificationDTO[];
  unreadCount: number;
}
