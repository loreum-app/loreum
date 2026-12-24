/*
 * A manuscript on its way to a Word or EPUB file. These are plain values, so
 * they can be passed to the worker that writes the file.
 */

export type ManuscriptFormat = "docx" | "epub";
export type ManuscriptLayout = "standard" | "plain";

/** A scene's Markdown with each `[[link]]` as a mark, and the links' words. */
export interface SceneText {
  text: string;
  words: string[];
}

export interface ManuscriptPicture {
  type: "jpg" | "png";
  data: Uint8Array;
  width: number;
  height: number;
}

export interface Manuscript {
  title: string;
  /** What the person typed, or "" for none. */
  author: string;
  /** A BCP 47 tag. */
  language: string;
  wordCount: number;
  /** Names the book in reading apps; a UUID. */
  identifier: string;
  createdAt: Date;
  parts: { heading: string; scenes: SceneText[] }[];
  pictures: Map<string, ManuscriptPicture>;
}

export interface ManuscriptJob {
  format: ManuscriptFormat;
  layout: ManuscriptLayout;
  manuscript: Manuscript;
}

export interface Formatting {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  /** An http, https, or mailto address. */
  href?: string;
}

export type Inline =
  | ({ kind: "text"; text: string } & Formatting)
  | { kind: "break" }
  | { kind: "picture"; id: string; caption: string }
  /** Refers to one of the notes of the same text. */
  | { kind: "note"; index: number };

export type Block =
  | { kind: "paragraph"; content: Inline[] }
  | { kind: "heading"; level: number; content: Inline[] }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "list"; ordered: boolean; start: number; items: Block[][] }
  | { kind: "code"; text: string }
  | { kind: "table"; align: TableAlign[]; rows: Inline[][][] }
  | { kind: "rule" };

export type TableAlign = "left" | "center" | "right" | null;

export interface SceneBlocks {
  blocks: Block[];
  /** Footnotes, in the order the text first refers to them. */
  notes: Block[][];
}

/** Everything XML 1.0 forbids, and the control characters it discourages. */
const NOT_XML =
  /[^\t\n\r\u0020-\u007e\u0085\u00a0-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu;

/** Text that XML can hold, with every line ending as "\n". */
export const xmlSafe = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(NOT_XML, "");

const MAX_WRITTEN_BYTES = 100 * 1024 * 1024;

/** The text would make a larger file than one download may. */
export class WrittenSizeError extends Error {
  override readonly name = "WrittenSizeError";
}

/**
 * Counts roughly how many bytes of XML a file takes. Its text is limited
 * before, but a short text can stand for much more: an address that many
 * links share is written for each, and a table's short rows are filled up.
 */
export class WrittenSize {
  private bytes = 0;

  add(bytes: number) {
    this.bytes += bytes;
    if (this.bytes > MAX_WRITTEN_BYTES)
      throw new WrittenSizeError("The file would be too large");
  }
}

const RTL =
  "\\p{Script=Hebrew}\\p{Script=Arabic}\\p{Script=Syriac}\\p{Script=Thaana}\\p{Script=Nko}\\p{Script=Adlam}\\p{Script=Mandaic}\\p{Script=Samaritan}\\p{Script=Hanifi_Rohingya}";
const FIRST_LETTER = /\p{L}/u;
const RTL_LETTER = new RegExp(`[${RTL}]`, "u");

/** Whether text runs right to left, from its first letter; null without one. */
export function isRightToLeft(text: string): boolean | null {
  const letter = FIRST_LETTER.exec(text)?.[0];
  return letter === undefined ? null : RTL_LETTER.test(letter);
}

export function isRightToLeftLanguage(language: string): boolean {
  const { script } = new Intl.Locale(language).maximize();
  return ["Hebr", "Arab", "Syrc", "Thaa", "Nkoo", "Adlm", "Rohg"].includes(
    script ?? "",
  );
}

const LEFT_TO_RIGHT_LETTER = `[\\p{L}--[${RTL}]]`;
const RTL_STRETCH = new RegExp(
  `[${RTL}](?:[^\\p{L}]|[${RTL}])*(?<=[\\p{L}\\p{M}])`,
  "gv",
);
const LTR_STRETCH = new RegExp(
  `${LEFT_TO_RIGHT_LETTER}(?:[^\\p{L}]|${LEFT_TO_RIGHT_LETTER})*(?<=[\\p{L}\\p{M}])`,
  "gv",
);

/**
 * Text split where its direction changes. Spaces and marks between two
 * directions take the paragraph's.
 */
export function directionRuns(
  text: string,
  rightToLeft: boolean,
): { text: string; rightToLeft: boolean }[] {
  const runs: { text: string; rightToLeft: boolean }[] = [];
  let end = 0;
  const add = (part: string, direction: boolean) => {
    if (part) runs.push({ text: part, rightToLeft: direction });
  };
  for (const match of text.matchAll(rightToLeft ? LTR_STRETCH : RTL_STRETCH)) {
    add(text.slice(end, match.index), rightToLeft);
    add(match[0], !rightToLeft);
    end = match.index + match[0].length;
  }
  add(text.slice(end), rightToLeft);
  return runs;
}

/** The words of inline content, for its direction. */
export const plainText = (content: readonly Inline[]) =>
  content.map((node) => (node.kind === "text" ? node.text : " ")).join("");

/** Inline content in runs that share one link, or none. */
export function linkRuns(
  content: readonly Inline[],
): { href?: string; content: Inline[] }[] {
  const runs: { href?: string; content: Inline[] }[] = [];
  for (const node of content) {
    const href = node.kind === "text" ? node.href : undefined;
    const last = runs.at(-1);
    if (last && last.href === href) last.content.push(node);
    else runs.push({ href, content: [node] });
  }
  return runs;
}
