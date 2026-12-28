import { SaxesParser, type SaxesTagPlain } from "saxes";

/*
 * What every reader of .xlsx files needs of their XML. Each reader has its own
 * words for a file it refuses, which `refusal` makes.
 */

/** How much XML is parsed at a time. */
const PARSED_AT_ONCE = 512 * 1024;

export interface XmlHandlers {
  open: (name: string, attributes: Record<string, string>) => void;
  close?: (name: string) => void;
  text?: (text: string) => void;
  /** Asked now and then; the rest is left unread once it is true. */
  isDone?: () => boolean;
}

/** Tag names come without their namespace prefix. */
export function parseXml(
  bytes: Uint8Array,
  refusal: () => Error,
  handlers: XmlHandlers,
): void {
  const local = (name: string) => name.slice(name.indexOf(":") + 1);
  const parser = new SaxesParser();
  parser.on("error", () => {
    throw refusal();
  });
  // No spreadsheet program writes one, and entities are declared in it.
  parser.on("doctype", () => {
    throw refusal();
  });
  parser.on("opentag", (tag: SaxesTagPlain) =>
    handlers.open(local(tag.name), tag.attributes),
  );
  parser.on("closetag", (tag) => handlers.close?.(local(tag.name)));
  parser.on("text", (text) => handlers.text?.(text));
  parser.on("cdata", (text) => handlers.text?.(text));

  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let start = 0; start < bytes.length; start += PARSED_AT_ONCE) {
    const end = start + PARSED_AT_ONCE;
    let text: string;
    try {
      text = decoder.decode(bytes.subarray(start, end), {
        stream: end < bytes.length,
      });
    } catch {
      throw refusal();
    }
    parser.write(text);
    if (handlers.isDone?.()) return;
  }
  parser.close();
}

/**
 * The texts that cells name by their position. A workbook without text cells,
 * or with inline ones only, has none.
 */
export function sharedStrings(
  bytes: Uint8Array | null | undefined,
  refusal: () => Error,
): string[] {
  const strings: string[] = [];
  if (!bytes) return strings;
  let current = "";
  let inText = false;
  let phonetic = false;
  parseXml(bytes, refusal, {
    open: (name) => {
      if (name === "si") current = "";
      else if (name === "rPh") phonetic = true;
      else if (name === "t") inText = !phonetic;
    },
    text: (text) => {
      if (inText) current += text;
    },
    close: (name) => {
      if (name === "si") strings.push(unescaped(current));
      else if (name === "rPh") phonetic = false;
      else if (name === "t") inText = false;
    },
  });
  return strings;
}

/** The column of a cell's reference, from 0: 0 for "A1". */
export function columnOf(reference: string): number {
  let column = 0;
  for (const letter of /^[A-Z]{1,3}/.exec(reference)?.[0] ?? "") {
    column = column * 26 + letter.charCodeAt(0) - 64;
  }
  return column - 1;
}

/** Characters that XML can't hold are written as _x0008_. */
export const unescaped = (text: string) =>
  text
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_match, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    )
    .replace(/\r\n?/g, "\n");
