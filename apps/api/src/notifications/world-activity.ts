/** Emitted when something people may be emailed about happened in a world. */
export const WORLD_ACTIVITY_EVENT = "world.activity";

export interface WorldActivity {
  projectId: string;
}

/**
 * Emitted, after the change is saved, when records were shared with people
 * who couldn't see them before.
 */
export const WORLD_RECORD_REVEALED_EVENT = "world.record-revealed";

export interface WorldRecordRevealed {
  projectId: string;
  /** The people it was shared with; the actor among them is left out. */
  recipientUserIds: string[];
  /** Who shared it, or null when nobody signed in did. */
  actorUserId: string | null;
  /** The records that were shared, or that something shared belongs to. */
  recordIds: string[];
  /**
   * What was shared: records, other names, status changes, and secret
   * sections. Checked for each recipient when the email is written, so what
   * was taken back in the meantime isn't counted, and a record of which
   * several things were shared counts once.
   */
  revealedIds: string[];
}

/** The type of the notifications rows that hold reveals until they are emailed. */
export const RECORD_REVEALED_TYPE = "record_revealed";
