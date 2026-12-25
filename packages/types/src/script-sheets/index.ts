/** Limits of voice scripts and translation sheets. */
export const SCRIPT_SHEET_LIMITS = {
  /** Texts in one sheet, coming or going. */
  rows: 20_000,
  uploadBytes: 10 * 1024 * 1024,
  /** Languages one world can be translated into. */
  languages: 50,
  /** Rows of each kind that a review lists; it counts the rest. */
  listed: 200,
} as const;

/** Who says a text, besides a character's id. */
export const NARRATOR = "narrator";
export const PLAYER = "player";

/** Which texts a sheet or a mark covers. Without any, the whole world. */
export interface ScriptSheetFilter {
  /** A character's id, "narrator", or "player" (the player's replies). */
  speaker?: string;
  /** A quest's id: its own texts and the conversations it uses. */
  quest?: string;
  /** A conversation's id. */
  conversation?: string;
}

export interface ScriptSheetOptions extends ScriptSheetFilter {
  /** The language of a translation sheet; a voice script has none. */
  language?: string;
}

export interface ScriptSheetSummary {
  speakers: { key: string; name: string }[];
  quests: { id: string; name: string }[];
  conversations: { id: string; name: string }[];
  /** Codes of the languages with a mark or a translation. */
  languages: string[];
  /** Whether anything of the world is marked as recorded. */
  hasRecorded: boolean;
  /** How many texts the filter covers, and how they compare with the mark. */
  counts: {
    texts: number;
    added: number;
    changed: number;
    removed: number;
    /** Translations of the current text, and of an earlier one. */
    translated: number;
    outOfDate: number;
  };
  /** Names what was counted, for a mark of the same set. */
  version: string;
  /** Names the texts alone, whatever was marked of them. */
  textsVersion: string;
}

export interface MarkScriptSheetRequest extends ScriptSheetOptions {
  version: string;
}

/** How many texts a mark or an upload changed. */
export interface ScriptSheetSaved {
  saved: number;
}

/** A row of an uploaded sheet whose translation can be saved. */
export interface TranslationReviewRow {
  /** The row's number in the sheet. */
  row: number;
  id: string;
  /** The quest or conversation. */
  place: string;
  /** The text the translation was made from. */
  original: string;
  /** The text as it is now, when the original has changed since. */
  current: string | null;
  translation: string;
  /** The translation it replaces, if any. */
  previous: string | null;
  /** Variables, tags, and formatting marks that differ from the original's. */
  missing: string[];
  extra: string[];
}

export interface TranslationReviewList {
  count: number;
  /** The first of them (SCRIPT_SHEET_LIMITS.listed). */
  rows: TranslationReviewRow[];
}

/** What saving an uploaded sheet would do. Each row is in one list. */
export interface TranslationReview {
  language: string;
  added: TranslationReviewList;
  changed: TranslationReviewList;
  /** The original moved on; saved, and marked as out of date. */
  outOfDate: TranslationReviewList;
  /** Marks don't match; saved only when asked. */
  mismatched: TranslationReviewList;
  /** Rows whose id no text has: deleted since, or never one of this world. */
  unknown: { count: number; rows: { row: number; id: string }[] };
  /** Rows that change nothing, and rows without a translation. */
  unchanged: number;
  empty: number;
  /** An older original than the saved translation's; not saved. */
  superseded: number;
  /** Names what was reviewed, for saving the same thing. */
  version: string;
}
