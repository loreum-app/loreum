import type { Tx } from "../audit/record-snapshot";

/**
 * Makes writes of one world wait for a change of its calendar, and that
 * change wait for them, so that no date is placed by a calendar that is being
 * replaced: a change of the calendar or its undo holds the calendar alone, and
 * every other write shares it.
 *
 * It comes before a world's other locks, so that no two changes wait for each
 * other. Locking a record, the world, or its renames shares the calendar first
 * (see record-snapshot.ts), and so does a batch. A change that starts with
 * another lock calls this before it, and one that needs the calendar alone
 * takes it so from the start: one that shares it already could wait for
 * another that does the same.
 */
export async function lockCalendar(
  tx: Tx,
  projectId: string,
  hold: "shared" | "alone",
): Promise<void> {
  const key = calendarKey(projectId);
  if (hold === "alone") {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  } else {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${key}))`;
  }
}

export function calendarKey(projectId: string): string {
  return `calendar:${projectId}`;
}
