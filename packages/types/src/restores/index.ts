import type { HistoryChange, HistoryPerson, HistoryRecord } from "../history";

/** GET /projects/:slug/restore/reach: how far back a world can be restored. */
export interface RestoreReach {
  /** Null while nothing can be restored yet. */
  since: string | null;
  /**
   * Why not further back: the world's history starts there, or earlier changes
   * were recorded without everything that a restore needs.
   */
  limitedBy: "history" | "incomplete";
  /** A preview that is open, or a restore that is being made. */
  openRestoreId: string | null;
}

/**
 * - planning: the preview is being worked out.
 * - ready: the author can look through it and confirm it.
 * - applying: the world is being restored, and takes no changes.
 * - done, failed, canceled: it has ended. A failed one changed nothing.
 */
export type RestoreStatus =
  "planning" | "ready" | "applying" | "done" | "failed" | "canceled";

/**
 * What happens to a record. "moved" ones only change their place in an order.
 * "same" ones don't change: the list has them for a flag, and no count does.
 */
export type RestoreHeading = "back" | "away" | "changed" | "moved" | "same";

/** What else a list of the preview's records can be about. */
export type RestoreFlag =
  /** Secrets of the record are shared with nobody afterwards. */
  | "unshared"
  /** The record is open, comes back, and readers can find it again. */
  | "readable"
  /** A picture of it has no file any more. */
  | "lostPictures";

export interface RestoreCount {
  heading: RestoreHeading;
  /** As in HistoryRecord. */
  kind: string;
  count: number;
}

/** A text that was being written at the moment. */
export interface RestoreSitting {
  id: string;
  record: HistoryRecord;
  from: string;
  to: string;
  /** Which text comes back: from the end of that time, or from before it. */
  choice: "after" | "before";
}

/** Words that are secret now and that the restored record would show. */
export interface RestoreExposure {
  /** Names it in RestoreChoices.texts. */
  key: string;
  record: HistoryRecord;
  /** The first of them. */
  passages: string[];
  /** How many there are besides these. */
  more: number;
  /** The record was deleted since and comes back. */
  comesBack: boolean;
  /**
   * Null until the author has decided. "keep" leaves the record's name and
   * texts, or for one that comes back, hides them from readers.
   */
  choice: RestoreTextChoice | null;
}
export type RestoreTextChoice = "restore" | "keep";

export interface WorldRestore {
  id: string;
  status: RestoreStatus;
  /** The moment. */
  at: string;
  /** What was done right after it, in one sentence. */
  before: string | null;
  person: HistoryPerson | null;
  startedAt: string;
  /** When the preview is deleted. */
  expiresAt: string;
  /** Why it failed, or why it has to be confirmed again. */
  message: string | null;
  /** Null until the preview is worked out. */
  preview: RestorePreviewSummary | null;
}

export interface RestorePreviewSummary {
  /** Send it with the confirmation. */
  seen: string;
  counts: RestoreCount[];
  flagged: Record<RestoreFlag, number>;
  /** Who can read the records flagged "readable". */
  readers: "public" | "players" | null;
  /** Characters that go away with who plays them. */
  losesPlayer: { character: string; players: string[] }[];
  sittings: RestoreSitting[];
  exposures: RestoreExposure[];
  /** Texts with changes that couldn't be saved, which are lost. */
  unsavedTexts: HistoryRecord[];
  /** Whose changes since the moment are taken back, and of how many records. */
  people: { person: HistoryPerson; records: number }[];
  /** Who wrote in the world in the last minutes. */
  writing: HistoryPerson[];
  /** The world becomes private, because its story cutoff can mean another day. */
  becomesPrivate: boolean;
  /** Names of what readers could read again that no list shows. */
  alsoReadable: string[];
  /**
   * Records that the history doesn't explain. The world can't be restored to
   * this moment while there are any.
   */
  unexplained: HistoryRecord[];
  /**
   * Records with a part that can't come back, because its id is in use by
   * now. The world can't be restored to this moment then either.
   */
  taken: HistoryRecord[];
}

/** One record of GET /projects/:slug/restores/:id/records. */
export interface RestoreRecord {
  id: string;
  heading: RestoreHeading;
  record: HistoryRecord;
  flags: RestoreFlag[];
  /** What it has besides its fields, such as "2 other names, 1 status change". */
  parts: string | null;
  /** From the record now to the restored one; empty unless "changed". */
  changes: HistoryChange[];
}

export interface RestoreRecordList {
  records: RestoreRecord[];
  total: number;
}

/** PATCH /projects/:slug/restores/:id: only what is sent changes. */
export interface RestoreChoices {
  sittings?: Record<string, RestoreSitting["choice"]>;
  texts?: Record<string, RestoreTextChoice>;
}

export const RESTORE_PAGE = 50;
