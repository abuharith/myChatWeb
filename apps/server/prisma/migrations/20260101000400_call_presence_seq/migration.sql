-- VoidLink: ordering for call-presence announcements
--
-- The conversation list learns about joinable group calls from two places: an
-- event pushed when a call starts, becomes joinable or ends, and a snapshot
-- that answers `call:presence:sync` for a tab that just connected. The snapshot
-- is answered asynchronously, so its answer can arrive after a newer event and
-- used to replace it. Both now carry a sequence from this clock, and a client
-- only applies an answer newer than the last one it saw for a conversation.
--
-- The sequence lives in the database rather than in the API process because a
-- snapshot may be answered by a different instance (Redis adapter) than the one
-- that emitted the event; a per-process counter would not be comparable across
-- nodes.

CREATE SEQUENCE IF NOT EXISTS "call_presence_seq" AS bigint;
