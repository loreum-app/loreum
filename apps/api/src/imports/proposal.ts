import type {
  ImportKind,
  ImportPlace,
  ImportSource,
  ImportTable,
  ImportWarning,
} from "@loreum/types";

/*
 * What was found in an author's files, before anything is saved. The review
 * and the saving use only this, whatever made it: a reader of files here, or
 * something else later. A proposal is plain JSON.
 */

export interface Proposal {
  source: ImportSource;
  records: ProposedRecord[];
  warnings: ImportWarning[];
  /** Warnings past the ones listed. */
  moreWarnings: number;
  /** The sheets of a spreadsheet, for matching their columns. */
  tables: ImportTable[];
  /** The pictures that records use, by the number their text names. */
  pictures: ProposedPicture[];
}

export interface ProposedRecord {
  /** Unique in the proposal, and the same each time the same files are read. */
  key: string;
  kind: ImportKind;
  name: string;
  /** The folder, sheet, or template it came from. */
  group: string;
  place: ImportPlace;
  secret: boolean;
  summary: string;
  /**
   * Markdown: an entity's description or an article's content. It can hold
   * links to other records (linkTo), pictures (pictureMark), and the markers of
   * `sections`.
   */
  text: string;
  /** For an article, a part of its text. */
  backstory: string;
  /** Only authors read them, so an article gets them as a secret section. */
  notes: string;
  /** Text that only authors read. */
  secrets: string;
  /** The words of the secret sections whose markers `text` holds. */
  sections: { id: string; body: string }[];
  otherNames: string[];
  tags: string[];
  fields: { label: string; value: string }[];
  /** An article's category. */
  category: string | null;
  /** The record that an article is under. */
  parent: string | null;
  /** Numbers of pictures for the gallery that the text doesn't show. */
  pictures: number[];
}

export interface ProposedPicture {
  file: string;
  /** 0 for a picture that was left out. */
  byteSize: number;
}

/** A record with nothing in it but what is given. */
export function proposedRecord(
  given: Pick<ProposedRecord, "key" | "kind" | "name" | "group" | "place"> &
    Partial<ProposedRecord>,
): ProposedRecord {
  return {
    secret: false,
    summary: "",
    text: "",
    backstory: "",
    notes: "",
    secrets: "",
    sections: [],
    otherNames: [],
    tags: [],
    fields: [],
    category: null,
    parent: null,
    pictures: [],
    ...given,
  };
}

// A private-use character marks what Loreum put in the text. It is removed
// from the author's own text first, so a file can't write one of these.
const MARK = "\uE000";
/** This character and those the text converters use while they work. */
const MARKS = /[\uE000-\uE002]/g;

export function withoutMarks(text: string): string {
  return text.replace(MARKS, "");
}

/** A link to another record of the proposal. */
export function linkTo(key: string, label?: string | null): string {
  return label ? `[[${MARK}${key}|${label}]]` : `[[${MARK}${key}]]`;
}

/** Whether a link's target or a picture's source was written by Loreum. */
export function isMark(target: string): boolean {
  return target.startsWith(MARK);
}

const LINK = /\[\[\uE000([^[\]|]+)(?:\|([^[\]]*))?\]\]/g;

/** The text with each link to a record of the proposal replaced by what `write` gives. */
export function replaceLinks(
  text: string,
  write: (link: string, key: string, label: string | undefined) => string,
): string {
  return text.replace(LINK, (link, key: string, label: string | undefined) =>
    write(link, key, label),
  );
}

/** Where the text shows a picture. */
export function pictureMark(picture: number, caption: string): string {
  return `![${caption.replace(/[[\]\\\r\n]/g, " ").trim()}](${MARK}${picture})`;
}

// Without "[" in the caption, which pictureMark takes out: many "![" in a row
// would make the search slow.
const PICTURE_MARK = /!\[([^[\]\n]*)\]\(\uE000(\d+)\)/g;

/** The numbers of the pictures that the text shows. */
export function picturesIn(text: string): number[] {
  return [...text.matchAll(PICTURE_MARK)].map((match) => Number(match[2]));
}

/** The text with each picture replaced by what `write` gives. */
export function replacePictures(
  text: string,
  write: (picture: number, caption: string) => string,
): string {
  return text.replace(PICTURE_MARK, (_mark, caption: string, number: string) =>
    write(Number(number), caption),
  );
}
