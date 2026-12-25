import type { ImportWarning } from "@loreum/types";
import { FileRefusal } from "../files/refusal";
import type { Proposal } from "../proposal";

export interface InputFile {
  name: string;
  bytes: Uint8Array;
}

export interface ReadOptions {
  maxRecords: number;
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
    { file: string; keys: string[] }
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
   * Something was hidden in the record with this key because of a mark, such
   * as `The tag "secret-society"`, that may not mean it. A mark is listed once.
   */
  hidUnclear(mark: string, file: string, key: string): void {
    const known = this.unclear.get(mark);
    if (!known) this.unclear.set(mark, { file, keys: [key] });
    else if (known.keys.at(-1) !== key) known.keys.push(key);
  }

  /** The unclear marks first: they need the author's decision. */
  all(): ImportWarning[] {
    const hidden = new Warnings();
    for (const [mark, { file, keys }] of this.unclear) {
      hidden.add(
        file,
        `${mark} may mean that readers mustn't see something, so it is hidden in ${keys.length === 1 ? "this record" : `${keys.length.toLocaleString("en-US")} records`}. Open what they may see.`,
      );
    }
    return [...hidden.list, ...this.list];
  }
}

export function extensionOf(path: string): string {
  return /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
}

export const tooManyRecords = (maxRecords: number) =>
  new FileRefusal(
    `One import can hold ${maxRecords.toLocaleString("en-US")} records. Import the files in parts.`,
  );
