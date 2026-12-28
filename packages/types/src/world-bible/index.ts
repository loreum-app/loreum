import type { EntityName, EntityStatusChange } from "../entities";
import type { QuestStatus } from "../quests";
import type { ReferenceResolutions } from "../references";
import type { Relationship } from "../relationships";

/**
 * Whose copy of the world bible an author asks for: a player's, a visitor's
 * to the public wiki, or the authors' own, the only one with secrets.
 */
export type WorldBibleAudience = "players" | "public" | "authors";

/** No pictures, one for each record, or every picture in the galleries. */
export type WorldBiblePictures = "none" | "main" | "all";

/**
 * Parts of records a bible can leave out. The other contents are named by
 * the keys in WorldBible.available.
 */
export type WorldBibleDetail =
  "facts" | "backstory" | "notes" | "relationships";

/** Query of GET /projects/:slug/world-bible. */
export interface WorldBibleRequest {
  /** Authors only; "players" when left out. */
  audience?: WorldBibleAudience;
  /** Contents and details to leave out, separated by commas. */
  without?: string;
  /** "main" when left out. */
  pictures?: WorldBiblePictures;
  /** Counted from 1; one past the last gives the last. */
  part?: number;
}

export interface WorldBible {
  world: { name: string; description: string | null };
  /** Null for a player, whose bible holds what they can read. */
  audience: WorldBibleAudience | null;
  /** The date the public's copy stops at, when the world has a cutoff. */
  until: string | null;
  /** What this reader's bible could hold, chosen or not. */
  available: { key: string; title: string; count: number }[];
  /** Records in all parts together. */
  total: number;
  /** Counted from 1. */
  part: number;
  parts: number;
  /**
   * The same in every part of one bible. A part with another value was made
   * after the world changed, so a record can be missing between the two or in
   * both.
   */
  contents: string;
  /** Every chapter of the whole bible, with the parts it is in. */
  outline: {
    title: string;
    count: number;
    firstPart: number;
    lastPart: number;
  }[];
  /** The chapters of this part, with the records of theirs that are in it. */
  chapters: WorldBibleChapter[];
  /** What the texts of this part refer to, for records that are in it. */
  references: ReferenceResolutions;
}

export interface WorldBibleChapter {
  title: string;
  records: WorldBibleRecord[];
}

/** A record named in a bible, which the page links when it is printed too. */
export interface WorldBibleLink {
  id: string;
  name: string;
}

/** Plain text, or the records it names. */
export type WorldBibleValue = string | WorldBibleLink[];

export interface WorldBibleFact {
  label: string;
  value: WorldBibleValue;
  /** The value is Markdown with references. */
  markdown?: boolean;
}

export interface WorldBibleText {
  /** The record a secret text belongs to. */
  id?: string;
  /** The record's field, which its secret sections name. */
  field: string;
  /** Null for a record's main text, which needs no heading. */
  label: string | null;
  text: string;
  /** Only authors read this text. Not sent in a character's own player's copy. */
  secret?: boolean;
}

export interface WorldBiblePicture {
  url: string;
  caption: string | null;
  /** Null for a picture stored elsewhere. */
  width: number | null;
  height: number | null;
}

export interface WorldBibleTable {
  label: string;
  columns: string[];
  rows: { id: string; cells: WorldBibleValue[] }[];
}

/** A plot point or a scene. */
export interface WorldBibleEntry {
  id: string;
  name: string;
  facts: WorldBibleFact[];
  text: string | null;
}

/** A row whose secret marker only the authors' copy has. */
type WithOptionalSecret<T extends { secret: boolean }> = Omit<T, "secret"> & {
  secret?: boolean;
};

/** The plot points of a plotline, or the scenes of one part of a work. */
export interface WorldBibleGroup {
  id: string;
  name: string | null;
  notes: string | null;
  entries: WorldBibleEntry[];
}

export interface WorldBibleRecord {
  id: string;
  name: string;
  /** What kind of record it is, or its date. */
  line: string | null;
  /** Hidden from players and the public. Sent only in the authors' copy. */
  secret?: boolean;
  summary?: string | null;
  names?: WithOptionalSecret<EntityName>[];
  statuses?: WithOptionalSecret<EntityStatusChange>[];
  questStatus?: QuestStatus;
  facts: WorldBibleFact[];
  tables?: WorldBibleTable[];
  pictures?: WorldBiblePicture[];
  texts: WorldBibleText[];
  /** The secret sections of its texts. Sent only in the authors' copy. */
  sections?: { id: string; body: string }[];
  relationships?: Relationship[];
  groups?: WorldBibleGroup[];
  /** Places on a map, as fractions of its width and height. */
  pins?: (WorldBibleLink & { x: number; y: number })[];
}
