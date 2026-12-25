import { COMMON_WORDS } from "./common-words";
import { codeRanges, parseReferences, type ParsedReference } from "./markup";

/*
 * Finds the places in a text where a record's name is written without a
 * link. What counts as a place, and what makes one less sure, is described in
 * docs/superpowers/specs/2026-12-24-unlinked-names.md.
 */

/** A name to look for. */
export interface SearchedName {
  /** Whose name it is; the caller's own key. */
  id: string;
  name: string;
  /** True for what is counted in the plural, such as an item or a group. */
  thing: boolean;
}

export interface TextSpan {
  start: number;
  end: number;
}

/** A place where one of the names is written. */
export interface FoundName<N extends SearchedName> extends TextSpan {
  sure: boolean;
  /** The names that are written here: more than one when records share it. */
  names: N[];
}

interface Word extends TextSpan {
  ascii: boolean;
}

interface Token extends TextSpan {
  /** Lower case, without accents. */
  folded: string;
  /** Lower case, with accents in one form. */
  exact: string;
}

/** One way a name can be written: as it is, or in the plural. */
interface Form<N extends SearchedName> {
  name: N;
  tokens: { folded: string; exact: string; capital: boolean }[];
  /** What is between the words, and before and after them. */
  gaps: string[];
  lead: string;
  trail: string;
  plural: boolean;
  /** Where the words that carry the meaning start: past "the", "a", "an". */
  content: number;
  /** Every word that carries the meaning is a common one. */
  common: boolean;
  short: boolean;
}

interface Match<N extends SearchedName> extends FoundName<N> {
  /** 0 as written, 1 in the plural, 2 with other accents. */
  rank: number;
}

const ACCENTS = /[\u0300-\u036f]/g;
const LETTER_OR_DIGIT = /[\p{L}\p{M}\p{N}]/u;
/** The first script written without spaces, Thai, starts here. */
const FIRST_UNSPACED = 0x0e00;
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const UNSPACED_RUN = new RegExp(`${UNSPACED.source}+`, "gu");
const KATAKANA = /[\p{Script=Katakana}ー]/u;
const HANGUL = /[\uac00-\ud7a3]/;
/** What Korean attaches to a name. */
const PARTICLES = new Set(
  "은 는 이 가 을 를 의 에 에게 에서 께 께서 한테 와 과 랑 이랑 도 만 로 으로 아 야 부터 까지 처럼 보다 씨 님 이다 이라 라고 이라고".split(
    " ",
  ),
);
/** "Ilsa's", and "Ilsa'd" and the like in dialogue. */
const ENDINGS = new Set(["s", "d", "ll", "ve", "re", "m"]);
const ARTICLES = new Set(["the", "a", "an"]);
const SPACES = /[ \t\u00a0\u2007\u2009\u202f]+/g;

const lower = (text: string) => text.toLowerCase().normalize("NFC");
const fold = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(ACCENTS, "").normalize("NFC");

/** Punctuation and spaces in the form they are compared in. */
const gapKey = (text: string) =>
  text.replace(SPACES, " ").replace(/[’‘ʼ]/g, "'").replace(/[‐‑]/g, "-");

function tokenOf(text: string, { start, end, ascii }: Word): Token {
  const word = text.slice(start, end);
  if (ascii) {
    const folded = word.toLowerCase();
    return { start, end, folded, exact: folded };
  }
  return { start, end, folded: fold(word), exact: lower(word) };
}

const ASCII_WORD = new Uint8Array(128);
for (let code = 0; code < 128; code++) {
  ASCII_WORD[code] = /[a-z0-9]/i.test(String.fromCharCode(code)) ? 1 : 0;
}
const WORD_START = /[\p{L}\p{N}]/gu;
const WORD_HERE = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/uy;

/**
 * The next word from `from` on, or null. A run in a script without spaces is
 * no word, but a Latin name beside it still is one. This runs for every word
 * of a world, so plain letters are read without a pattern.
 */
function nextWord(text: string, from: number): Word | null {
  let start = from;
  for (; start < text.length; start++) {
    const code = text.charCodeAt(start);
    if (code >= 128) {
      WORD_START.lastIndex = start;
      const next = WORD_START.exec(text);
      if (!next) return null;
      // Plain letters before it would have ended this loop first.
      start = next.index;
      if (!UNSPACED.test(next[0])) break;
      UNSPACED_RUN.lastIndex = start;
      start = UNSPACED_RUN.exec(text)!.index;
      start = UNSPACED_RUN.lastIndex - 1;
      continue;
    }
    if (ASCII_WORD[code]) break;
  }
  if (start >= text.length) return null;
  let end = start;
  while (end < text.length) {
    const code = text.charCodeAt(end);
    if (code < 128) {
      if (!ASCII_WORD[code]) return { start, end, ascii: true };
      end++;
      continue;
    }
    // Dashes, curly quotes, and the like end a word as spaces do.
    if (end > start && code >= 0x2000 && code <= 0x206f)
      return { start, end, ascii: true };
    WORD_HERE.lastIndex = start;
    const word = WORD_HERE.exec(text)![0];
    const unspaced = hasUnspaced(word) ? word.search(UNSPACED) : -1;
    return {
      start,
      end: start + (unspaced > 0 ? unspaced : word.length),
      ascii: false,
    };
  }
  return { start, end, ascii: true };
}

function wordsOf(text: string): TextSpan[] {
  const words: TextSpan[] = [];
  for (let word = nextWord(text, 0); word; word = nextWord(text, word.end)) {
    words.push(word);
  }
  return words;
}

function hasUnspaced(text: string): boolean {
  for (let at = 0; at < text.length; at++) {
    if (text.charCodeAt(at) >= FIRST_UNSPACED) return UNSPACED.test(text);
  }
  return false;
}

/** The plural of a word, or null when it may be one already. */
function pluralOf(word: string): string | null {
  if (!/^[a-z]{3,}$/i.test(word)) return null;
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/man$/i.test(word)) return `${word.slice(0, -2)}en`;
  if (/(?:ss|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  if (/s$/i.test(word)) return null;
  return `${word}s`;
}

function formsOf<N extends SearchedName>(name: N): Form<N>[] {
  const text = name.name.trim();
  const words = wordsOf(text);
  if (!words.length) return [];
  const parts = words.map(({ start, end }) => text.slice(start, end));
  const folded = parts.map(fold);
  const content = parts.length > 1 && ARTICLES.has(folded[0]!) ? 1 : 0;
  const meaning = folded.slice(content);
  const form = {
    name,
    gaps: words
      .slice(1)
      .map(({ start }, at) => gapKey(text.slice(words[at]!.end, start))),
    lead: gapKey(text.slice(0, words[0]!.start)),
    // "Who Goes There?" is found without its question mark too.
    trail: gapKey(text.slice(words.at(-1)!.end)).replace(/^[.!?…]+$/, ""),
    content,
    common: meaning.every((word) => COMMON_WORDS.has(word)),
    short:
      meaning.length === 1 &&
      (/^\p{N}+$/u.test(meaning[0]!) ||
        [...meaning[0]!].length <= (HANGUL.test(meaning[0]!) ? 1 : 2)),
  };
  const tokensOf = (list: string[]) =>
    list.map((part) => ({
      folded: fold(part),
      exact: lower(part),
      capital: /^\p{Lu}/u.test(part),
    }));
  const forms: Form<N>[] = [
    { ...form, tokens: tokensOf(parts), plural: false },
  ];
  const plural = form.trail ? null : pluralOf(parts.at(-1)!);
  if (plural) {
    forms.push({
      ...form,
      tokens: tokensOf([...parts.slice(0, -1), plural]),
      plural: true,
    });
  }
  return forms;
}

/** Finds many names at once. Make one for a world and use it for every text. */
export class NameFinder<N extends SearchedName = SearchedName> {
  /** Forms of one word, by that word. */
  private readonly single = new Map<string, Form<N>[]>();
  /** Forms of several words, by the first two (see pairKey). */
  private readonly several = new Map<string, Form<N>[]>();
  /** The first words of the forms in `several`. */
  private readonly starts = new Set<string>();
  /** Names in scripts without spaces, by their first character. */
  private readonly runs = new Map<string, { literal: string; name: N }[]>();

  constructor(names: readonly N[]) {
    for (const name of names) {
      const literal = name.name.trim().normalize("NFC");
      const first = String.fromCodePoint(literal.codePointAt(0) ?? 0x20);
      if (UNSPACED.test(first)) {
        push(this.runs, first, { literal, name });
        continue;
      }
      for (const form of formsOf(name)) {
        const [first, second] = form.tokens;
        if (!second) {
          push(this.single, first!.folded, form);
          continue;
        }
        this.starts.add(first!.folded);
        push(
          this.several,
          pairKey(first!.folded, form.gaps[0]!, second.folded),
          form,
        );
      }
    }
  }

  /** The places in `text`, in order. None overlap. */
  find(text: string): FoundName<N>[] {
    const matches = [...this.matchesOfWords(text), ...this.matchesInRuns(text)];
    if (!matches.length) return [];
    // The first to start wins, then the longest, then the closest form.
    matches.sort(
      (a, b) => a.start - b.start || b.end - a.end || a.rank - b.rank,
    );
    const skipped = unlinkableSpans(text);
    const found: FoundName<N>[] = [];
    let cursor = 0;
    let at = 0;
    for (let i = 0; i < matches.length; i++) {
      const best = matches[i]!;
      if (best.start < cursor) continue;
      while (at < skipped.length && skipped[at]!.end <= best.start) at++;
      if (at < skipped.length && skipped[at]!.start < best.end) continue;
      const same = [best];
      while (
        matches[i + 1]?.start === best.start &&
        matches[i + 1]!.end === best.end &&
        matches[i + 1]!.rank === best.rank
      ) {
        same.push(matches[++i]!);
      }
      cursor = best.end;
      found.push({
        start: best.start,
        end: best.end,
        sure: same.every(({ sure }) => sure),
        names: same.flatMap(({ names }) => names),
      });
    }
    return found;
  }

  private matchesOfWords(text: string): Match<N>[] {
    const matches: Match<N>[] = [];
    if (!this.single.size && !this.several.size) return matches;
    const add = (forms: Form<N>[] | undefined, first: Token) => {
      for (const form of forms ?? []) {
        const match = matchForm(text, form, first);
        if (match) matches.push(match);
      }
    };
    let next: Word | null;
    for (let word = nextWord(text, 0); word; word = next) {
      next = nextWord(text, word.end);
      const written = text.slice(word.start, word.end);
      const folded = word.ascii ? written.toLowerCase() : fold(written);
      // Most words start no name, so nothing else is made for them.
      for (const key of word.ascii ? [folded] : keysOf(folded)) {
        const forms = this.single.get(key);
        if (forms) add(forms, tokenOf(text, word));
      }
      if (!next || !this.starts.has(folded)) continue;
      const gap = gapKey(text.slice(word.end, next.start));
      for (const key of keysOf(tokenOf(text, next).folded)) {
        add(this.several.get(pairKey(folded, gap, key)), tokenOf(text, word));
      }
    }
    return matches;
  }

  private *matchesInRuns(text: string): Generator<Match<N>> {
    if (!this.runs.size) return;
    for (const { index } of text.matchAll(new RegExp(UNSPACED, "gu"))) {
      const first = String.fromCodePoint(text.codePointAt(index)!);
      for (const { literal, name } of this.runs.get(first) ?? []) {
        if (!text.startsWith(literal, index)) continue;
        const end = index + literal.length;
        if (!isRunOfItsOwn(text, literal, index, end)) continue;
        yield {
          start: index,
          end,
          names: [name],
          sure: KATAKANA.test(first) || [...literal].length > 2,
          rank: 0,
        };
      }
    }
  }
}

const pairKey = (first: string, gap: string, second: string) =>
  `${first}\n${gap}\n${second}`;

function push<V>(map: Map<string, V[]>, key: string, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** The keys a word can be found under: a Korean one also without a particle. */
function keysOf(folded: string): string[] {
  if (!HANGUL.test(folded)) return [folded];
  const keys = [folded];
  for (let length = 1; length < folded.length; length++) {
    if (PARTICLES.has(folded.slice(length))) keys.push(folded.slice(0, length));
  }
  return keys;
}

/**
 * Whether a name in a script without spaces isn't a part of a longer word,
 * where that can be told: katakana is written in runs, and a vowel sign
 * belongs to the letter before it.
 */
function isRunOfItsOwn(
  text: string,
  literal: string,
  start: number,
  end: number,
): boolean {
  const before = text[start - 1] ?? "";
  const after = text[end] ?? "";
  if (KATAKANA.test(literal[0]!) && KATAKANA.test(before)) return false;
  if (KATAKANA.test(literal.at(-1)!) && KATAKANA.test(after)) return false;
  return !/\p{M}/u.test(after);
}

function matchForm<N extends SearchedName>(
  text: string,
  form: Form<N>,
  first: Token,
): Match<N> | null {
  const { tokens, gaps } = form;
  let last = first;
  let end = first.end;
  let accents = false;
  let lowered = 0;
  let capitals = 0;
  for (let i = 0; i < tokens.length; i++) {
    const wanted = tokens[i]!;
    let found = first;
    if (i > 0) {
      const word = nextWord(text, last.end);
      if (!word) return null;
      if (gapKey(text.slice(last.end, word.start)) !== gaps[i - 1]) return null;
      found = tokenOf(text, word);
    }
    end = found.end;
    if (found.folded !== wanted.folded) {
      const particle =
        i === tokens.length - 1 &&
        HANGUL.test(wanted.folded) &&
        found.folded.startsWith(wanted.folded) &&
        PARTICLES.has(found.folded.slice(wanted.folded.length));
      if (!particle) return null;
      end = found.start + wanted.folded.length;
    } else if (found.exact !== wanted.exact) {
      accents = true;
    }
    if (i >= form.content && wanted.capital) {
      capitals++;
      if (/^\p{Ll}/u.test(text.slice(found.start, found.start + 2))) lowered++;
    }
    last = found;
  }

  let start = first.start;
  if (form.lead) {
    start -= form.lead.length;
    if (start < 0 || gapKey(text.slice(start, first.start)) !== form.lead) {
      return null;
    }
  }
  if (form.trail) {
    const trail = text.slice(end, end + form.trail.length);
    if (gapKey(trail) !== form.trail) return null;
    end += form.trail.length;
  }
  const edges = edgesOf(text, start, end);
  if (edges === "inside") return null;

  const single = tokens.length - form.content === 1;
  const inLowerCase = capitals > 0 && lowered === capitals;
  if (inLowerCase && single && form.common) return null;
  return {
    start,
    end,
    names: [form.name],
    sure:
      edges === "free" &&
      !accents &&
      !inLowerCase &&
      !(single && (form.common || form.short)) &&
      !(form.plural && (single || !form.name.thing)),
    rank: accents ? 2 : form.plural ? 1 : 0,
  };
}

/**
 * How a name touches what is around it: "free", "joined" to another word by a
 * hyphen or as in "d'Orla", or "inside" something that isn't the name.
 */
function edgesOf(
  text: string,
  start: number,
  end: number,
): "free" | "joined" | "inside" {
  const isWord = (at: number) =>
    at >= 0 && at < text.length && LETTER_OR_DIGIT.test(text[at]!);
  const before = text[start - 1] ?? "";
  const after = text[end] ?? "";
  // "\\[[Ilsa]]" is written to show its brackets.
  if (/\\\[{0,2}$/.test(text.slice(Math.max(0, start - 3), start))) {
    return "inside";
  }
  if (before === "@" || before === "#" || after === "@") return "inside";
  if ((before === "_" || before === ".") && isWord(start - 2)) return "inside";
  if ((after === "_" || after === ".") && isWord(end + 1)) return "inside";
  let joined = false;
  if (/['’‑-]/.test(before) && isWord(start - 2)) joined = true;
  if (/[‑-]/.test(after) && isWord(end + 1)) joined = true;
  if (/['’]/.test(after) && isWord(end + 1)) {
    const ending = /^[\p{L}\p{M}\p{N}]{1,3}/u.exec(
      text.slice(end + 1, end + 8),
    );
    if (!ENDINGS.has(ending![0].toLowerCase())) return "inside";
  }
  return joined ? "joined" : "free";
}

// Each pattern reads a bounded stretch from where it starts, and stops at the
// next place it could start, so a long hostile text stays linear.
const HEADING = /^ {0,3}#{1,6}(?:[ \t][^\n]*)?$/gm;
const UNDERLINED_HEADING = /^[ \t]*[^\s][^\n]*\n {0,3}(?:=+|-+)[ \t]*$/gm;
const LINK =
  /!?\[[^[\]\n]{0,1000}\](?:\([^()\n]{0,2000}(?:\([^()\n]{0,500}\)[^()\n]{0,500})?\)|\[[^[\]\n]{0,200}\])/g;
const LINK_DEFINITION = /^ {0,3}\[[^[\]\n]{1,200}\]:[^\n]*$/gm;
const BRACKETS = /\[[^[\]\n]{0,1000}\]/g;
const TAG = /<[/a-z][^<>\n]{0,2000}>/gi;
const ADDRESS = /(?:\b[a-z][a-z0-9+.-]{0,20}:\/\/|\bwww\.)[^\s<>]+/gi;
const EMAIL = /[\w.+-]{1,64}@[\w.-]{1,255}/g;

/** The parts of a text that no link may be written into, in order. */
function unlinkableSpans(text: string): TextSpan[] {
  const spans: TextSpan[] = parseReferences(text).map(
    ({ start, end }: ParsedReference) => ({ start, end }),
  );
  const add = (pattern: RegExp) => {
    for (const match of text.matchAll(pattern)) {
      spans.push({ start: match.index, end: match.index + match[0].length });
    }
  };
  if (text.includes("`") || text.includes("~~~")) {
    for (const [start, end] of codeRanges(text)) spans.push({ start, end });
  }
  if (text.includes("#")) add(HEADING);
  if (/^ {0,3}(?:=|-)/m.test(text)) add(UNDERLINED_HEADING);
  if (text.includes("](") || text.includes("][")) add(LINK);
  if (text.includes("]:")) {
    const before = spans.length;
    add(LINK_DEFINITION);
    // Then "[Ilsa]" alone can be a link too.
    if (spans.length > before) add(BRACKETS);
  }
  if (text.includes("<")) {
    add(TAG);
    for (let start = text.indexOf("<!--"); start !== -1;) {
      const close = text.indexOf("-->", start + 4);
      const end = close === -1 ? text.length : close + 3;
      spans.push({ start, end });
      start = text.indexOf("<!--", end);
    }
  }
  if (text.includes("://") || /www\./i.test(text)) add(ADDRESS);
  if (text.includes("@")) add(EMAIL);

  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TextSpan[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

export interface Sentence {
  before: string;
  words: string;
  after: string;
}

/** The most of a sentence that is read on each side of a place. */
const READ = 400;
/** The most of it that is shown on each side. */
const SHOWN = 160;
/** The words on each side that tell a place from others. */
const CONTEXT_WORDS = 8;

/**
 * The sentence a place is in, as it reads: links show their words, and
 * emphasis and list marks are left out. A long one is cut at a word.
 */
export function sentenceAround(text: string, place: TextSpan): Sentence {
  const { before, words, after } = sentenceOf(text, place);
  return {
    before:
      before.length > SHOWN
        ? `…${before.slice(-SHOWN).replace(/^\S*\s+/, "")}`
        : before,
    words,
    after:
      after.length > SHOWN
        ? `${after.slice(0, SHOWN).replace(/\s+\S*$/, "")}…`
        : after,
  };
}

/**
 * What tells a place from the others in its text: the name as written with
 * the nearest words of its sentence. It stays the same when a word near it
 * becomes a link.
 */
export function placeContext(text: string, place: TextSpan): string {
  const { before, words, after } = sentenceOf(text, place);
  return [
    before.trim().split(/\s+/).slice(-CONTEXT_WORDS).join(" "),
    words,
    after.trim().split(/\s+/).slice(0, CONTEXT_WORDS).join(" "),
  ].join("\n");
}

function sentenceOf(text: string, { start, end }: TextSpan): Sentence {
  let before = text.slice(Math.max(0, start - READ), start);
  before = before.slice(before.lastIndexOf("\n") + 1);
  // A link that the cut went through.
  const close = before.indexOf("]]");
  if (close !== -1 && close < before.indexOf("[[") >>> 0) {
    before = before.slice(close + 2);
  }
  let after = text.slice(end, end + READ);
  const lineEnd = after.indexOf("\n");
  if (lineEnd !== -1) after = after.slice(0, lineEnd);
  const open = after.lastIndexOf("[[");
  if (open !== -1 && !after.includes("]]", open)) after = after.slice(0, open);

  before = asRead(before).replace(/^(?:>|[-+]|\d{1,9}[.)]|\s)+(?=\S|$)/, "");
  after = asRead(after);
  let from = 0;
  for (const stop of before.matchAll(/[.!?…]["'”’)]*\s+|[。！？]/g)) {
    from = stop.index + stop[0].length;
  }
  const stop = /[.!?…]["'”’)]*(?=\s|$)|[。！？]/.exec(after);
  return {
    before: before.slice(from),
    words: text.slice(start, end),
    after: stop ? after.slice(0, stop.index + stop[0].length) : after,
  };
}

/** Markdown as it reads in a line of text. */
function asRead(markdown: string): string {
  let out = "";
  let cursor = 0;
  for (const { start, end, target, label } of parseReferences(markdown)) {
    out += markdown.slice(cursor, start) + (label ?? target);
    cursor = end;
  }
  return (out + markdown.slice(cursor))
    .replace(/<!--[^\n]*?(?:-->|$)/g, "")
    .replace(/\*+|~~|`/g, "")
    .replace(/[ \t]+/g, " ");
}
