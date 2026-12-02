-- VoidLink: one live call per conversation
--
-- The service checks for an in-flight call before inserting, but two requests
-- can pass that check at the same time. This partial unique index makes the
-- invariant hold in the database: RINGING and ACTIVE are the only live states.
--
-- Prisma cannot express a partial index in schema.prisma, so this index is
-- intentionally SQL-only (the service maps its P2002 to a 409 CONFLICT).

CREATE UNIQUE INDEX "calls_conversation_live_key"
  ON "calls"("conversationId")
  WHERE "status" IN ('RINGING', 'ACTIVE');
