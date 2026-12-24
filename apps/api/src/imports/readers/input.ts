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

/** The most text that one record of a file may hold, in characters. */
export const TEXT_MAX = 95_000;
/** The most that one picture may hold (ImagesService has the same limit). */
export const PICTURE_MAX_BYTES = 8 * 1024 * 1024;
/** The most that the pictures of one import may hold together. */
export const PICTURES_MAX_BYTES = 150 * 1024 * 1024;

/** What a reader finds; readFiles adds the rest. */
export type FileProposal = Pick<Proposal, "records" | "warnings" | "pictures">;

export class Warnings {
  readonly list: ImportWarning[] = [];

  add(file: string, message: string, row?: number): void {
    this.list.push({ place: { file, ...(row && { row }) }, message });
  }
}

export function extensionOf(path: string): string {
  return /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
}

export const tooManyRecords = (maxRecords: number) =>
  new FileRefusal(
    `One import can hold ${maxRecords.toLocaleString("en-US")} records. Import the files in parts.`,
  );
