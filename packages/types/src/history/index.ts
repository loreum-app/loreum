/** What a ledger entry recorded. UNDO entries reverse an earlier entry. */
export type HistoryOperation = "CREATE" | "UPDATE" | "DELETE" | "UNDO";

interface HistoryChangeBase {
  /**
   * Stable key of what changed: a field name ("status"), a custom field
   * ("customFields.rank"), or a part of the record ("images", "infobox.Born").
   */
  field: string;
  /** What people call the field, e.g. "Status" or "Voice notes". */
  label: string;
  /** One sentence, e.g. "Changed Status from Alive to Deceased". */
  summary: string;
}

/**
 * One thing an entry changed. Values are display text (option labels, names
 * of referenced records), never ids or JSON; null means empty.
 *
 * - value: a short value, already stated in full by `summary`.
 * - text: long text (descriptions, manuscripts); `summary` only names the
 *   field, so readers compare `before` and `after` themselves.
 * - list: names added to or removed from a set, such as tags.
 * - order: the same items in a new order.
 * - other: a change `summary` describes completely, such as a gallery image
 *   becoming the profile image.
 */
export type HistoryChange =
  | (HistoryChangeBase & {
      kind: "value";
      before: string | null;
      after: string | null;
    })
  | (HistoryChangeBase & {
      kind: "text";
      before: string | null;
      after: string | null;
    })
  | (HistoryChangeBase & {
      kind: "list";
      added: string[];
      removed: string[];
    })
  | (HistoryChangeBase & {
      kind: "order";
      before: string[];
      after: string[];
    })
  | (HistoryChangeBase & { kind: "other" });

/** The record an entry is about, for a list that mixes records. */
export interface HistoryRecord {
  /**
   * Lowercase noun for the record's kind ("character", "lore article"), or a
   * custom entity type's name as its owner wrote it.
   */
  kind: string;
  /** The record's name or title; null for records without one. */
  name: string | null;
}

export interface HistoryPerson {
  id: string;
  /** Their name, or their username when they have none. */
  name: string;
}

/** A long text of a record: its field in the snapshots, and its label. */
export interface HistoryText {
  field: string;
  label: string;
}

/** An entry of GET /projects/:slug/history. */
export interface HistoryEntry {
  id: string;
  createdAt: string;
  operation: HistoryOperation;
  targetModel: string;
  targetId: string;
  /** Entries written by one action share it; see LedgerEntry.operationId. */
  operationId: string | null;
  /** True on the first entry of an MCP batch; undoing it undoes the batch. */
  batch: boolean;
  /**
   * How many records one undo of the entry takes back: several when it opens
   * an operation that changed several. Null for a player, whom the number
   * would tell of records that they can't see.
   */
  undoes: number | null;
  undoneByEntryId: string | null;
  undoOfEntryId: string | null;
  /** An undo that takes the entry back is running now. */
  undoing: boolean;
  /** False for entries recorded before undo existed, and for project creation. */
  reversible: boolean;
  actorType: string;
  actorId: string;
  actorLabel: string | null;
  /**
   * The person who made the change, in the app or with an API key or AI
   * connection they created. Null when the entry predates people being
   * recorded and its user, key, or connection was deleted.
   */
  person: HistoryPerson | null;
  /**
   * Everyone whose changes the entry holds, in the order they joined in: the
   * people who wrote in a text while its automatic saves extended the entry,
   * or `person` alone. Accounts deleted since are left out.
   */
  contributors: HistoryPerson[];
  /**
   * When automatic saves last extended the entry; null for a change made once,
   * at createdAt.
   */
  lastChangedAt: string | null;
  /**
   * The texts POST .../history/:id/restore puts back to how this entry left
   * them. Empty when the entry changed no text, is the record's latest, or the
   * record is gone, and always for a player.
   */
  restorableTexts: HistoryText[];
  /**
   * The restore of the world to an earlier moment that wrote the entry. Its
   * first entry, which `opens` it, stands for all of them in the list.
   */
  restore: {
    id: string;
    at: string;
    opens: boolean;
    /** The moment of the restore that it took back, if it took one back. */
    undoes: string | null;
  } | null;
  /**
   * Whether the world can be restored to just before the entry. Always false
   * for someone who can't restore it.
   */
  canRestoreBefore: boolean;
  /** Flat display snapshots of the record before and after the change. */
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  record: HistoryRecord;
  /** The entry in one sentence, e.g. "Changed Status and Species". */
  summary: string;
  /** What an UPDATE or UNDO changed, in the order the record shows its fields. */
  changes: HistoryChange[];
  /**
   * Set when the entry stands in the list for a whole import, or for the undo
   * of one. Null on every other entry, those of an import's own records too.
   */
  import: HistoryImport | null;
}

/** An import that the history shows as one entry. */
export interface HistoryImport {
  id: string;
  /** The entry stands for the undo of the import. */
  isUndo: boolean;
  /** Entities and lore articles that it saved, or that the undo took back. */
  records: number;
  /** How much of what the import changed was undone since. */
  undone: "none" | "partly" | "all";
  /**
   * The reader can undo what is left with POST /me/imports/:id/undo: they
   * made the import, it is still kept, and no part of the work on it is
   * running.
   */
  canUndo: boolean;
  /**
   * The entries whose undo, in this order, takes back what is left of a
   * partly undone import that `canUndo` is false for. Empty on others.
   */
  left: string[];
  /** An undo runs whose progress the reader can see on the import's own page. */
  hasProgress: boolean;
}

/** POST /projects/:slug/history/:id/undo: the new entry. */
export interface UndoneEntry extends HistoryEntry {
  /** One sentence for each thing the undo didn't share with players again. */
  notices: string[];
}

/** GET /projects/:slug/history/:id/undo: what undoing the entry would do now. */
export interface UndoPreview {
  /** What the undo would stop sharing with players, one sentence each. */
  notices: string[];
}

/** POST /projects/:slug/history/:id/restore: the new entry. */
export interface RestoredEntry extends HistoryEntry {
  /** One sentence for each kind of secret section now shared with nobody. */
  notices: string[];
}

/**
 * GET /projects/:slug/history/:id/restore: what restoring the entry would do
 * now to the record's secret sections and to who can read their words.
 */
export interface RestorePreview {
  /** What the restore would stop sharing with players, as an undo says it. */
  notices: string[];
  sections: {
    /** Were added since, and are deleted. */
    removed: number;
    /** Stay in the text, because the version had them in another text. */
    staying: number;
  };
  /** Texts the entry didn't change that lose a section to one it did. */
  otherTexts: HistoryText[];
  /**
   * Passages of the restored open text that are in a secret section now.
   * Everyone who can read the record could read them again.
   */
  exposed: string[];
}

export interface HistoryListResponse {
  entries: HistoryEntry[];
  total: number;
}
