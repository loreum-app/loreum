/** Bringing spreadsheets, Markdown files, and World Anvil exports into a world. */

export type ImportSource = "SPREADSHEET" | "MARKDOWN" | "WORLD_ANVIL";

/**
 * READING: a job is reading the files. READY: the author reviews it.
 * SAVING: a job is saving it. DONE: saved. UNDOING: a job is taking it back,
 * after which it is DONE again. FAILED: the files couldn't be read.
 */
export type ImportState =
  "READING" | "READY" | "SAVING" | "DONE" | "UNDOING" | "FAILED";

/**
 * What a record becomes: an entity of a built-in type, a lore article, or an
 * entity of the custom type with the name after "TYPE:". A type that the
 * world doesn't have is created.
 */
export type ImportKind =
  "CHARACTER" | "LOCATION" | "ORGANIZATION" | "ARTICLE" | `TYPE:${string}`;

export const IMPORT_BUILT_IN_KINDS = [
  "CHARACTER",
  "LOCATION",
  "ORGANIZATION",
  "ARTICLE",
] as const satisfies readonly ImportKind[];

/** The longest name of a custom type. */
export const IMPORT_TYPE_NAME_MAX = 50;

/**
 * create: a new record. update: change the record that has the name. another:
 * a new record with a number after its name. skip: leave it out.
 */
export const IMPORT_ACTIONS = ["create", "update", "another", "skip"] as const;
export type ImportAction = (typeof IMPORT_ACTIONS)[number];

/** Where in the author's files something is. */
export interface ImportPlace {
  file: string;
  /** In a spreadsheet, as the spreadsheet program numbers rows. */
  row?: number;
  /** In a document with pages. */
  page?: number;
}

export interface ImportWarning {
  place: ImportPlace;
  message: string;
}

/** What a spreadsheet column fills. "field" is a custom field named as the heading. */
export const IMPORT_COLUMN_USES = [
  "ignore",
  "name",
  "otherNames",
  "summary",
  "description",
  "backstory",
  "notes",
  "secrets",
  "tags",
  "category",
  "secret",
  "field",
] as const;
export type ImportColumnUse = (typeof IMPORT_COLUMN_USES)[number];

export interface ImportColumn {
  /** From 0. */
  index: number;
  heading: string;
  /** The first values in the column. */
  samples: string[];
  use: ImportColumnUse;
}

/** One sheet of a spreadsheet. */
export interface ImportTable {
  id: string;
  file: string;
  /** The sheet's name, or null in a file that holds one table. */
  sheet: string | null;
  rowCount: number;
  kind: ImportKind;
  columns: ImportColumn[];
}

export interface ImportRecordChoice {
  action?: ImportAction;
  kind?: ImportKind;
  name?: string;
  secret?: boolean;
}

export interface ImportTableChoice {
  kind?: ImportKind;
  /** By column index. */
  columns?: Record<string, ImportColumnUse>;
}

/** What the author changed. What is left out keeps Loreum's choice. */
export interface ImportChoices {
  /** By table id. */
  tables?: Record<string, ImportTableChoice>;
  /** By group; a record's own choice wins. */
  groups?: Record<string, { kind?: ImportKind }>;
  /** By record key. */
  records?: Record<string, ImportRecordChoice>;
  /** false leaves every picture out. */
  pictures?: boolean;
  /** true hides every record, whatever the files or `records` say. */
  allSecret?: boolean;
}

export interface ImportRecord {
  key: string;
  name: string;
  kind: ImportKind;
  /** The folder, sheet, or template that the record came from. */
  group: string;
  place: ImportPlace;
  /** Hidden from players and the public wiki. */
  secret: boolean;
  /** How many secret texts it gets: its secret sections, and its Secrets. */
  secretTexts: number;
  pictures: number;
  /** What the name clashes with: a record of the world, or one before it in the files. */
  clash: "world" | "files" | null;
  action: ImportAction;
  /** Saved by an earlier part of this import; it can't be changed any more. */
  saved: boolean;
}

export interface ImportReview {
  records: ImportRecord[];
  /** How many records will be created or updated, by kind. */
  counts: { kind: ImportKind; create: number; update: number }[];
  skipped: number;
  /** Who can read what is saved open: everyone, everyone with the link, or only members. */
  audience: "public" | "link" | "members";
  /** How many of the records to save that audience can read afterwards. */
  open: number;
  /** Custom types that saving creates. */
  newTypes: string[];
  warnings: ImportWarning[];
  /** Warnings past the ones listed. */
  moreWarnings: number;
  pictures: {
    count: number;
    bytes: number;
    /** Whether they fit in the world owner's storage. */
    fit: boolean;
  };
  /** Why nothing can be saved into this world now, such as a plan's limit on worlds. */
  refusal: string | null;
  /** What saving does to the world's history, which the owner's plan limits. */
  history: {
    /** About how many changes it adds. */
    entries: number;
    /** The most that the plan keeps. */
    limit: number;
    /** Changes that are in the history now are deleted to make room. */
    losesEarlier: boolean;
    /** The whole import can be undone. An undo adds as many changes again. */
    canUndoAll: boolean;
  };
}

/** One entry in the world's history that an import made. */
export interface ImportPart {
  historyEntryId: string;
  records: number;
  /**
   * expired: the history doesn't go back that far any more. beyond: undoing
   * the newer parts first pushes this one out of the history.
   */
  undo: "possible" | "done" | "expired" | "beyond";
}

/** The counts leave out what was undone, in parts or record by record. */
export interface ImportResult {
  created: number;
  updated: number;
  pictures: number;
  parts: ImportPart[];
  warnings: ImportWarning[];
  moreWarnings: number;
}

export interface WorldImport {
  id: string;
  state: ImportState;
  source: ImportSource | null;
  files: { name: string; byteSize: number }[];
  /** The world it is saved into; null until a new world is made. */
  world: { slug: string; name: string } | null;
  /** The name for a new world, or null when it goes into an existing one. */
  newWorldName: string | null;
  /** In records while SAVING, and in parts of the result while UNDOING. */
  progress: {
    done: number;
    total: number;
    /** An estimate, once the first part is saved. */
    secondsLeft: number | null;
  };
  /** Why the last read, save, or undo stopped. */
  error: string | null;
  /** Empty in the list of imports, as is `tables`. */
  choices: ImportChoices;
  tables: ImportTable[];
  /** Only while READY. */
  review: ImportReview | null;
  /** What was saved, also when saving stopped partway. */
  result: ImportResult | null;
  createdAt: string;
  /** When an unfinished import and its files are deleted. */
  expiresAt: string;
}

/** One record's contents, for looking at before saving. */
export interface ImportRecordPreview {
  key: string;
  name: string;
  /** Markdown, with links as they will be saved. */
  text: string;
  backstory: string;
  notes: string;
  summary: string;
  /** Hidden parts of the text. */
  secrets: string[];
  otherNames: string[];
  tags: string[];
  fields: { label: string; value: string }[];
}

export const IMPORT_LIMITS = {
  /** Of one upload. */
  bytes: 50 * 1024 * 1024,
  files: 200,
  records: 5_000,
  /** Unfinished imports of one person. */
  open: 3,
  /** Days until an unfinished import is deleted. */
  days: 7,
  nameLength: 100,
} as const;
