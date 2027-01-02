-- "Mark as unread" (WP-F F7): per-account flag on the chat membership.
-- Additive only: existing rows get false and no data is moved.
ALTER TABLE "participants" ADD COLUMN "markedUnread" BOOLEAN NOT NULL DEFAULT false;
