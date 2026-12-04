import { prisma } from './prisma';

/**
 * One clock for every call-presence announcement about every conversation.
 * It lives in the database so an event emitted by one API instance and a
 * snapshot read by another still compare: a process-local counter would let a
 * stale snapshot win on a second node.
 *
 * The value is claimed only after the call write has committed (see
 * `emitCallPresence`), so a higher sequence always means the state it describes
 * was already stored when the sequence was handed out.
 */
export async function nextPresenceSeq(): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ seq: bigint }>>`
    SELECT nextval('call_presence_seq') AS seq
  `;
  return Number(rows[0]?.seq ?? 0);
}

/**
 * The clock as of now, read once before a snapshot queries the database. Any
 * event announced while that query runs takes a higher value and therefore
 * wins on the client, which is what keeps a slow snapshot from dropping a call
 * that started after it was asked for.
 */
export async function currentPresenceSeq(): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ seq: bigint }>>`
    SELECT CASE WHEN is_called THEN last_value ELSE 0 END AS seq
    FROM call_presence_seq
  `;
  return Number(rows[0]?.seq ?? 0);
}
