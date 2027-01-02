-- Admin storage tools (WP-F F5): the cleanup action goes in the moderation log.
-- No table changes: attachments keep their rows and get `purgedAt` set.
ALTER TYPE "ModerationActionType" ADD VALUE 'DELETE_OLD_MEDIA';
