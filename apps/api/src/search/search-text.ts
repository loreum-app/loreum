/*
 * Pure text rules of the search: how a query is read, how a name matches it,
 * and how an excerpt is cut. foldText and wordsOf apply the same rules as the
 * SQL functions search_fold and search_split, which write the index;
 * search-text.spec.ts compares them.
 */

/** Accents and vowel points, which don't count when text is compared. */
const MARKS = /[\u0300-\u036f\u0591-\u05c7\u0610-\u061a\u064b-\u065f\u0670]/g;
/** Letters that Unicode doesn't take apart into a letter and an accent. */
const PLAIN: Record<string, string> = {
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  ħ: "h",
  ŧ: "t",
  ı: "i",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  þ: "th",
};
const PLAIN_LETTERS = new RegExp(`[${Object.keys(PLAIN).join("")}]`, "g");
const NOT_IN_WORDS =
  /[^\p{Alphabetic}\p{N}\u0900-\u0963\u0966-\u109f\u1780-\u17d3]+/u;
/** Scripts written without spaces between words. */
const UNSPACED =
  "\\u0e00-\\u0eff\\u1000-\\u109f\\u1780-\\u17ff\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u{20000}-\\u{3ffff}";
const UNSPACED_RUN = new RegExp(`([${UNSPACED}]+)`, "gu");
const UNSPACED_WORD = new RegExp(`^[${UNSPACED}]`, "u");
const ASCII = /^\p{ASCII}*$/u;

/** The longest word the index keeps; see search_words. */
const MAX_WORD = 60;
/** The words of a query that are used; later ones are ignored. */
export const MAX_QUERY_WORDS = 8;

/** Text for comparison: lower case, without accents. */
export function foldText(text: string): string {
  if (ASCII.test(text)) return text.toLowerCase();
  return text
    .normalize("NFKD")
    .replace(MARKS, "")
    .toLowerCase()
    .replace(PLAIN_LETTERS, (letter) => PLAIN[letter]!)
    .normalize("NFC");
}

/** The words of folded text, in order. */
export function wordsOf(folded: string): string[] {
  return folded.split(NOT_IN_WORDS).filter((word) => word !== "");
}

/**
 * A folded name as names are compared: its words separated by one space, and
 * a word with an apostrophe kept whole.
 */
export function nameKeyOf(folded: string): string {
  return wordsOf(
    folded.replace(
      /(?<=[\p{Alphabetic}\p{N}])['’ʼ](?=[\p{Alphabetic}\p{N}])/gu,
      "",
    ),
  ).join(" ");
}

export interface QueryWord {
  text: string;
  /** The word as a tsquery, or null when it is looked for in names alone. */
  inText: string | null;
}

export interface ParsedQuery {
  /** The whole query as names are stored for comparison. */
  nameKey: string;
  /** The words a record must have; none when the query has no letters. */
  words: QueryWord[];
}

/**
 * A query as its words. A single letter among longer words is ignored, since
 * most are half-typed or left over from an apostrophe. A word of one or two
 * letters is looked for as a whole word in text, and longer ones as the
 * beginning of a word.
 */
export function parseQuery(query: string): ParsedQuery {
  const folded = foldText(query);
  const all = [...new Set(wordsOf(folded.replace(UNSPACED_RUN, " $1 ")))];
  const isLetter = (word: string) =>
    [...word].length === 1 && !UNSPACED_WORD.test(word);
  const used = all.some((word) => !isLetter(word))
    ? all.filter((word) => !isLetter(word))
    : all.slice(0, 1);
  return {
    nameKey: nameKeyOf(folded),
    words: used.slice(0, MAX_QUERY_WORDS).map((word) => ({
      text: word,
      inText: textQuery(word),
    })),
  };
}

/** Words hold letters, marks, and digits alone, so quoting them is enough. */
function textQuery(word: string): string | null {
  const letters = [...word];
  if (UNSPACED_WORD.test(word)) {
    if (letters.length === 1) return `'${word}':*`;
    return letters
      .slice(0, -1)
      .map((letter, at) => `'${letter}${letters[at + 1]}'`)
      .join(" & ");
  }
  if (letters.length === 1) return null;
  const kept = letters.slice(0, MAX_WORD).join("");
  return letters.length === 2 ? `'${kept}'` : `'${kept}':*`;
}

/** How well a name matches, best first. */
export const NAME_MATCH = {
  whole: 0,
  start: 1,
  wordStarts: 2,
  inside: 3,
  typo: 4,
} as const;

/** How a name matches the whole query without mistakes, or null. */
export function nameMatch(nameKey: string, query: ParsedQuery): number | null {
  if (nameKey === query.nameKey) return NAME_MATCH.whole;
  if (query.nameKey && nameKey.startsWith(query.nameKey)) {
    return NAME_MATCH.start;
  }
  if (!query.words.length) return null;
  const words = nameKey.split(" ");
  if (
    query.words.every(({ text }) => words.some((word) => word.startsWith(text)))
  ) {
    return NAME_MATCH.wordStarts;
  }
  return query.words.every(({ text }) => nameKey.includes(text))
    ? NAME_MATCH.inside
    : null;
}

/** The typing mistakes a query word may have: none in a short one. */
export function mistakesAllowed(word: string): number {
  const { length } = [...word];
  if (length < 4) return 0;
  return length < 8 ? 1 : 2;
}

/**
 * Whether a word of a name begins with the query's word but for the mistakes
 * allowed. The first letter may be one of them.
 */
export function isMistyped(queryWord: string, nameWord: string): boolean {
  const allowed = mistakesAllowed(queryWord);
  if (!allowed) return false;
  return distanceToPrefix([...queryWord], [...nameWord], allowed) <= allowed;
}

/**
 * The fewest letters to add, remove, change, or swap with a neighbour that
 * turn `typed` into the beginning of `word`.
 */
function distanceToPrefix(
  typed: readonly string[],
  word: readonly string[],
  allowed: number,
): number {
  // A longer beginning than this costs more than is allowed.
  const width = Math.min(word.length, typed.length + allowed);
  let before: number[] = [];
  let previous = Array.from({ length: width + 1 }, (_, at) => at);
  for (let i = 1; i <= typed.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= width; j += 1) {
      const same = typed[i - 1] === word[j - 1];
      let cost = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (same ? 0 : 1),
      );
      if (
        i > 1 &&
        j > 1 &&
        typed[i - 1] === word[j - 2] &&
        typed[i - 2] === word[j - 1]
      ) {
        cost = Math.min(cost, before[j - 2]! + 1);
      }
      current.push(cost);
    }
    before = previous;
    previous = current;
  }
  return Math.min(...previous);
}

/** Where a match is in a text, as [start, end) offsets. */
export type Mark = [number, number];

/** Folded text with the offset in the original of each folded character. */
interface FoldedAt {
  folded: string;
  at: number[];
}

function foldWithOffsets(text: string): FoldedAt {
  const at: number[] = [];
  let folded = "";
  let offset = 0;
  for (const letter of text) {
    const plain =
      letter.charCodeAt(0) < 128 ? letter.toLowerCase() : foldText(letter);
    folded += plain;
    for (let i = 0; i < plain.length; i += 1) at.push(offset);
    offset += letter.length;
  }
  at.push(offset);
  return { folded, at };
}

const IN_WORD = /[\p{Alphabetic}\p{N}\p{M}]/u;

/** Where the query's words are in a text, in order and not overlapping. */
export function marksIn(text: string, words: readonly string[]): Mark[] {
  const { folded, at } = foldWithOffsets(text);
  const found: Mark[] = [];
  for (const word of words) {
    const letters = [...word].length;
    const spaced = !UNSPACED_WORD.test(word);
    for (
      let from = folded.indexOf(word);
      from >= 0;
      from = folded.indexOf(word, from + word.length)
    ) {
      const end = from + word.length;
      // A match in text begins a word, and a short one is a whole word.
      if (spaced && from > 0 && IN_WORD.test(folded[from - 1]!)) continue;
      if (
        spaced &&
        letters <= 2 &&
        end < folded.length &&
        IN_WORD.test(folded[end]!)
      ) {
        continue;
      }
      found.push([at[from]!, at[end]!]);
    }
  }
  return inOrder(found);
}

/** Marks by where they begin, with those that overlap made one. */
function inOrder(found: readonly Mark[]): Mark[] {
  const marks: Mark[] = [];
  for (const mark of [...found].sort((a, b) => a[0] - b[0])) {
    const last = marks.at(-1);
    if (last && mark[0] < last[1]) last[1] = Math.max(last[1], mark[1]);
    else marks.push([...mark]);
  }
  return marks;
}

/**
 * Where the query's words are in a name, as marksIn returns them: at the start of its words when they
 * are there, and otherwise anywhere in it.
 */
export function marksInName(name: string, words: readonly string[]): Mark[] {
  const { folded, at } = foldWithOffsets(name);
  return inOrder(
    words.flatMap((word): Mark[] => {
      const [mark] = marksIn(name, [word]);
      if (mark) return [mark];
      const from = folded.indexOf(word);
      return from < 0 ? [] : [[at[from]!, at[from + word.length]!]];
    }),
  );
}

export interface Excerpt {
  text: string;
  marks: Mark[];
}

const EXCERPT_BEFORE = 80;
const EXCERPT_LENGTH = 240;

/**
 * A short part of a text around the place where most of the query's words
 * are near each other, with where they are in it. The start of the text when
 * it holds none of them.
 */
export function excerptOf(text: string, words: readonly string[]): Excerpt {
  const plain = readable(text);
  const marks = marksIn(plain, words);
  const nearby = (first: number) =>
    new Set(
      marks
        .slice(first)
        .filter(([start]) => start < marks[first]![0] + EXCERPT_LENGTH / 2)
        .map(([start, end]) => foldText(plain.slice(start, end))),
    ).size;
  let best = 0;
  let bestCount = 0;
  // The first places decide; a long text can hold thousands.
  for (let at = 0; at < Math.min(marks.length, 50); at += 1) {
    const count = nearby(at);
    if (count > bestCount) [best, bestCount] = [at, count];
  }
  const from = marks.length
    ? wordStart(plain, Math.max(0, marks[best]![0] - EXCERPT_BEFORE))
    : 0;
  const to = wordEnd(plain, Math.min(plain.length, from + EXCERPT_LENGTH));
  const before = from > 0 ? "…" : "";
  const shift = before.length - from;
  return {
    text: before + plain.slice(from, to) + (to < plain.length ? "…" : ""),
    marks: marks
      .filter(([start, end]) => start >= from && end <= to)
      .map(([start, end]) => [start + shift, end + shift]),
  };
}

/** Markdown as one line of plain text, with the words of its links. */
function readable(markdown: string): string {
  return markdown
    .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\[\[(?:[^\]|\n]*\|)?([^\]|\n]*)\]\]/g, "$1")
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/\*\*|__|~~|`/g, "")
    .replace(/(^|[^\w*])\*(?=\S)|(\S)\*(?![\w*])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

function wordStart(text: string, at: number): number {
  if (at === 0) return 0;
  const space = text.indexOf(" ", at);
  return space >= 0 && space - at < 20 ? space + 1 : surrogateSafe(text, at);
}

function wordEnd(text: string, at: number): number {
  if (at >= text.length) return text.length;
  const space = text.lastIndexOf(" ", at);
  return space > 0 && at - space < 20 ? space : surrogateSafe(text, at);
}

/** An offset that doesn't split a character stored as two units. */
function surrogateSafe(text: string, at: number): number {
  const unit = text.charCodeAt(at);
  return unit >= 0xdc00 && unit <= 0xdfff ? at + 1 : at;
}
