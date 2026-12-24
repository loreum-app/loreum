import { FileRefusal } from "./refusal";
import { MAX_COLUMNS, tooManyRows, type Cell, type Sheet } from "./sheet";

/**
 * Reads a table of comma, semicolon, or tab separated values with at most
 * `maxRows` rows under its headings.
 */
export function readCsv(file: Uint8Array, maxRows: number): Sheet {
  const text = decodeText(file);
  const separator = separatorOf(text);
  const sheet: Sheet = { name: null, hidden: false, rows: [] };
  let number = 1;
  let cells = new Map<number, Cell>();
  let column = 0;

  const endCell = (value: string) => {
    const trimmed = value.replace(/\r\n?/g, "\n").trim();
    if (trimmed && column < MAX_COLUMNS) cells.set(column, { text: trimmed });
    column += 1;
  };
  const endRow = () => {
    if (cells.size) {
      if (sheet.rows.length > maxRows) {
        throw new FileRefusal(tooManyRows(maxRows));
      }
      sheet.rows.push({ number, cells });
    }
    number += 1;
    cells = new Map();
    column = 0;
  };

  let at = 0;
  for (;;) {
    let value = "";
    // Quotes count only where a cell begins with one.
    if (text[at] === '"') {
      at += 1;
      for (;;) {
        const quote = text.indexOf('"', at);
        if (quote === -1) {
          value += text.slice(at);
          at = text.length;
          break;
        }
        value += text.slice(at, quote);
        at = quote + 1;
        if (text[at] !== '"') break;
        value += '"';
        at += 1;
      }
    }
    const start = at;
    while (at < text.length && text[at] !== separator && !isBreak(text[at]!)) {
      at += 1;
    }
    endCell(value + text.slice(start, at));
    if (at >= text.length) break;
    if (text[at] === separator) {
      at += 1;
    } else {
      endRow();
      at += text.startsWith("\r\n", at) ? 2 : 1;
    }
  }
  endRow();
  return sheet;
}

const isBreak = (character: string) => character === "\n" || character === "\r";

/** The separator that is most common in the first line, outside quotes. */
function separatorOf(text: string): string {
  // In a tie the first one here wins: headings hold commas more often.
  const counts = new Map([
    ["\t", 0],
    [";", 0],
    [",", 0],
  ]);
  let quoted = false;
  for (const character of text) {
    if (character === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (isBreak(character)) break;
    else if (counts.has(character)) {
      counts.set(character, counts.get(character)! + 1);
    }
  }
  return [...counts].reduce((best, next) =>
    next[1] > best[1] ? next : best,
  )[0];
}

/**
 * The text of a file: UTF-8, UTF-16 with a byte order mark, or else the
 * Windows encoding that older versions of Excel write.
 */
export function decodeText(file: Uint8Array): string {
  if (file[0] === 0xff && file[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(file);
  }
  if (file[0] === 0xfe && file[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(file);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(file);
  } catch {
    return new TextDecoder("windows-1252").decode(file);
  }
}
