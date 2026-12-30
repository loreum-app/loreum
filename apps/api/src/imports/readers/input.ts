import type { ImportWarning } from "@loreum/types";
import { FileRefusal } from "../files/refusal";
import type { Proposal } from "../proposal";

export interface InputFile {
  name: string;
  bytes: Uint8Array;
}

export interface ReadOptions {
  maxRecords: number;
  /** The custom types of the world that the records go to. */
  typeNames?: readonly string[];
  /** Keeps the contents of the proposal's picture with this number. */
  keepPicture: (picture: number, contents: Uint8Array) => Promise<void>;
}

/** The most that one picture may hold (ImagesService has the same limit). */
export const PICTURE_MAX_BYTES = 8 * 1024 * 1024;
/** The most that the pictures of one import may hold together. */
export const PICTURES_MAX_BYTES = 150 * 1024 * 1024;
/** The most pictures of one import. */
export const PICTURES_MAX = 2_000;
/** The longest path in an archive, which also names a folder in the review. */
export const PATH_MAX = 500;
/** The longest warning. One can quote what is in a file. */
const MESSAGE_MAX = 500;

/** What a reader finds; readFiles adds the rest. */
export type FileProposal = Pick<Proposal, "records" | "warnings" | "pictures">;

export class Warnings {
  private readonly list: ImportWarning[] = [];
  /** Marks that may hide something, with where each was found. */
  private readonly unclear = new Map<
    string,
    {
      message: (records: HiddenRecords) => string;
      file: string;
      keys: string[];
      rows: number[];
    }
  >();

  add(file: string, message: string, row?: number): void {
    this.list.push({
      place: { file: file.slice(0, PATH_MAX), ...(row && { row }) },
      message:
        message.length > MESSAGE_MAX
          ? `${message.slice(0, MESSAGE_MAX)}…`
          : message,
    });
  }

  /**
   * The record with this key was hidden because of a mark, such as `The tag
   * "secret-society"`, that may not mean it. A mark is listed once, or once
   * for each sheet when the record is a row of one.
   */
  hidRecord(mark: string, file: string, key: string, row?: number): void {
    this.hid(
      `${mark} may mean a secret`,
      ({ isOne, these }) =>
        `${mark} may mean a secret, so Loreum hid ${these}. If ${isOne ? "it isn't" : "they aren't"} secret, untick Hidden for ${isOne ? "it" : "them"} under Records.`,
      { file, key, row },
    );
  }

  /** The same for a part of the record's text, such as what a heading holds. */
  hidText(mark: string, file: string, key: string): void {
    this.hid(
      `${mark} may mean a secret text`,
      ({ these }) =>
        `${mark} may mean a secret, so Loreum made its text a secret section in ${these}. If the text isn't secret, share it after the import.`,
      { file, key },
    );
  }

  /** The record's text was hidden because its HTML can't be read. */
  hidUnreadable(file: string, key: string, row?: number): void {
    this.hid(
      "HTML",
      ({ isOne, these }) =>
        `Loreum couldn't read the HTML in ${these}, so it hid the text in case it holds ${isOne ? "a secret" : "secrets"}.`,
      { file, key, row },
    );
  }

  private hid(
    reason: string,
    message: (records: HiddenRecords) => string,
    { file, key, row }: { file: string; key: string; row?: number },
  ): void {
    const id = row === undefined ? reason : `${reason}\n${file}`;
    const known = this.unclear.get(id) ?? { message, file, keys: [], rows: [] };
    this.unclear.set(id, known);
    if (known.keys.at(-1) === key) return;
    known.keys.push(key);
    if (row !== undefined) known.rows.push(row);
  }

  /** The unclear marks first: they need the author's decision. */
  all(): ImportWarning[] {
    const hidden = new Warnings();
    for (const { message, file, keys, rows } of this.unclear.values()) {
      const isOne = keys.length === 1;
      const these = isOne
        ? "this record"
        : `${keys.length.toLocaleString("en-US")} records${rowsLabel(rows)}`;
      hidden.add(file, message({ isOne, these }), isOne ? rows[0] : undefined);
    }
    return [...hidden.list, ...this.list];
  }
}

/** The records that a mark hid, as a sentence names them. */
interface HiddenRecords {
  isOne: boolean;
  these: string;
}

/** The most rows that a warning about several of them names. */
const ROWS_NAMED = 5;

function rowsLabel(rows: readonly number[]): string {
  if (!rows.length) return "";
  const more = rows.length - ROWS_NAMED;
  const named = rows.slice(0, ROWS_NAMED).join(", ");
  return ` (rows ${named}${more > 0 ? `, and ${more.toLocaleString("en-US")} more` : ""})`;
}

export function extensionOf(path: string): string {
  return /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
}

export const tooManyRecords = (maxRecords: number) =>
  new FileRefusal(
    `One import can hold ${maxRecords.toLocaleString("en-US")} records. Split the files into smaller imports.`,
  );
