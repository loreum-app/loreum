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
  /**
   * The names that are written here: more than one when records share it. Many
   * places have the same list, so work done for a list can be kept by it.
   */
  names: readonly N[];
}

interface Word extends TextSpan {
  ascii: boolean;
}

interface Token extends Word {
  /** Lower case, without accents. */
  folded: string;
  /** Lower case, with accents in one form. */
  exact: string;
}

/** One way a name can be written: as it is, or in the plural. */
interface Form {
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

/** Names that are written alike, but for which words have a capital. */
interface Spelling<N extends SearchedName> {
  names: N[];
  /** The names by their capitals, one list for each pattern. */
  byCapitals: Map<string, { form: Form; names: N[]; things: boolean }>;
}

/** Names that end at one word, with the same marks before and after them. */
interface Ending<N extends SearchedName> {
  lead: string;
  trail: string;
  /** By the words with their accents. */
  own: Map<string, Spelling<N>>;
  plural: Map<string, Spelling<N>>;
  /** All of them, for a text that has other accents. */
  any: Spelling<N>;
}

/** Names by their words, or by their characters in a script without spaces. */
interface Branch<V> {
  next: Map<string, Branch<V>>;
  ends: V[];
}

interface Match<N extends SearchedName> extends FoundName<N> {
  /** 0 as written, 1 in the plural, 2 with other accents. */
  rank: number;
}

const ACCENTS = /[\u0300-\u036f]/g;
const isAccent = (character: string) =>
  character >= "\u0300" && character <= "\u036f";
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
const LONGEST_PARTICLE = Math.max(...[...PARTICLES].map((p) => p.length));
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
    return { start, end, ascii, folded, exact: folded };
  }
  return { start, end, ascii, folded: fold(word), exact: lower(word) };
}

const ASCII_WORD = new Uint8Array(128);
for (let code = 0; code < 128; code++) {
  ASCII_WORD[code] = /[a-z0-9]/i.test(String.fromCharCode(code)) ? 1 : 0;
}
const WORD_START = /[\p{L}\p{N}]/gu;
/** It ends at a script without spaces, so a mixed run is read once. */
const WORD_HERE = new RegExp(
  `[\\p{L}\\p{N}](?:(?!${UNSPACED.source})[\\p{L}\\p{M}\\p{N}])*`,
  "uy",
);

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
    WORD_HERE.test(text);
    return { start, end: WORD_HERE.lastIndex, ascii: false };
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

function formsOf(name: string): Form[] {
  const text = name.trim();
  const words = wordsOf(text);
  if (!words.length) return [];
  const parts = words.map(({ start, end }) => text.slice(start, end));
  const folded = parts.map(fold);
  const content = parts.length > 1 && ARTICLES.has(folded[0]!) ? 1 : 0;
  const meaning = folded.slice(content);
  const form = {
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
  const forms: Form[] = [{ ...form, tokens: tokensOf(parts), plural: false }];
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

/** Words or characters read, and names added, before a pause. */
const STEPS = 2_000;

/** Runs work that can pause to its end without a pause. */
function atOnce<T>(work: Generator<void, T>): T {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

/** Finds many names at once. Make one for a world and use it for every text. */
export class NameFinder<N extends SearchedName = SearchedName> {
  /** By word, each with what is between it and the word before. */
  private readonly words: Branch<Ending<N>> = branch();
  /** Names in scripts without spaces, by character. */
  private readonly runs: Branch<{ names: N[] }> = branch();

  constructor(names: Iterable<N> = []) {
    atOnce(this.add(names));
  }

  /** Adds names. It pauses often, so a caller can let other work run. */
  *add(names: Iterable<N>): Generator<void, void> {
    let steps = 0;
    for (const name of names) {
      if (++steps % STEPS === 0) yield;
      const literal = name.name.trim().normalize("NFC");
      const first = String.fromCodePoint(literal.codePointAt(0) ?? 0x20);
      if (UNSPACED.test(first)) {
        const { ends } = branchAt(this.runs, literal.split(""));
        if (ends[0]) ends[0].names.push(name);
        else ends.push({ names: [name] });
        continue;
      }
      for (const form of formsOf(name.name)) this.addForm(name, form);
    }
  }

  private addForm(name: N, form: Form): void {
    const { lead, trail, tokens } = form;
    const { ends } = branchAt(
      this.words,
      tokens.map(({ folded }, i) => stepKey(form.gaps[i - 1], folded)),
    );
    let ending = ends.find((end) => end.lead === lead && end.trail === trail);
    if (!ending) {
      ending = {
        lead,
        trail,
        own: new Map(),
        plural: new Map(),
        any: { names: [], byCapitals: new Map() },
      };
      ends.push(ending);
    }
    const exact = tokens.map((token) => token.exact).join("\n");
    const spellings = form.plural ? ending.plural : ending.own;
    let spelling = spellings.get(exact);
    if (!spelling) {
      spelling = { names: [], byCapitals: new Map() };
      spellings.set(exact, spelling);
    }
    for (const list of [spelling, ending.any]) addSpelled(list, name, form);
  }

  /** The places in `text`, in order. None overlap. */
  find(text: string, options?: { isTitle?: boolean }): FoundName<N>[] {
    return atOnce(this.search(text, options));
  }

  /**
   * What `find` does. It pauses often, so a caller can let other work run. In
   * a title, a name that is all of it doesn't count: that is the name of what
   * has the title, and it would hide the shorter names in it.
   */
  *search(
    text: string,
    { isTitle = false }: { isTitle?: boolean } = {},
  ): Generator<void, FoundName<N>[]> {
    const skipped = new Skipped(text);
    const counts = ({ start, end }: { start: number; end: number }) =>
      !skipped.overlaps({ start, end }) &&
      !(isTitle && start === 0 && end === text.length);
    const words = yield* this.matchesOfWords(text, counts);
    const runs = yield* this.matchesInRuns(text, counts);
    const matches = runs.length
      ? [...words, ...runs].sort((a, b) => a.start - b.start)
      : words;
    const found: FoundName<N>[] = [];
    let cursor = 0;
    for (const { start, end, sure, names } of matches) {
      if (start < cursor) continue;
      cursor = end;
      found.push({ start, end, sure, names });
    }
    return found;
  }

  /** The longest match from each word on, in order. */
  private *matchesOfWords(
    text: string,
    counts: (at: { start: number; end: number }) => boolean,
  ): Generator<void, Match<N>[]> {
    const matches: Match<N>[] = [];
    if (!this.words.next.size) return matches;
    const words = new WordsAhead(text);
    let steps = 0;
    for (; words.at(0); words.advance()) {
      if (++steps % STEPS === 0) yield;
      // Most words start no name.
      const first = words.at(0)!;
      if (first.ascii && !this.words.next.has(first.folded)) continue;
      let best: Match<N> | null = null;
      let from = this.words;
      for (let i = 0; from.next.size; i++) {
        const word = words.at(i);
        if (!word) break;
        if (i > 0 && ++steps % STEPS === 0) yield;
        const gap = i ? words.gapBefore(i) : undefined;
        for (const particle of particlesOf(word)) {
          const folded = word.folded.slice(
            0,
            word.folded.length - particle.length,
          );
          const { ends } = from.next.get(stepKey(gap, folded)) ?? NOTHING;
          for (const ending of ends as Ending<N>[]) {
            const match = matchEnding(text, ending, words, i, folded);
            if (match && (!best || isCloser(match, best)) && counts(match)) {
              best = match;
            }
          }
        }
        const next = from.next.get(stepKey(gap, word.folded));
        if (!next) break;
        from = next;
      }
      if (best) matches.push(best);
    }
    return matches;
  }

  /** The longest match from each character of a script without spaces on. */
  private *matchesInRuns(
    text: string,
    counts: (at: { start: number; end: number }) => boolean,
  ): Generator<void, Match<N>[]> {
    const matches: Match<N>[] = [];
    if (!this.runs.next.size || !hasUnspaced(text)) return matches;
    let steps = 0;
    for (let start = 0; start < text.length; start++) {
      if (++steps % STEPS === 0) yield;
      let from = this.runs.next.get(text[start]!);
      let best: Match<N> | null = null;
      for (let end = start + 1; from; end++) {
        if (++steps % STEPS === 0) yield;
        const names = from.ends[0]?.names;
        if (
          names &&
          isRunOfItsOwn(text, start, end) &&
          counts({ start, end })
        ) {
          const literal = text.slice(start, end);
          const sure = KATAKANA.test(literal[0]!) || [...literal].length > 2;
          best = { start, end, names, sure, rank: 0 };
        }
        from = from.next.get(text[end] ?? "");
      }
      if (best) matches.push(best);
    }
    return matches;
  }
}

function branch<V>(): Branch<V> {
  return { next: new Map(), ends: [] };
}
const NOTHING: Branch<never> = branch();

function branchAt<V>(root: Branch<V>, keys: string[]): Branch<V> {
  let at = root;
  for (const key of keys) {
    let next = at.next.get(key);
    if (!next) {
      next = branch();
      at.next.set(key, next);
    }
    at = next;
  }
  return at;
}

const stepKey = (gap: string | undefined, folded: string) =>
  gap === undefined ? folded : `${gap}\n${folded}`;

function addSpelled<N extends SearchedName>(
  spelling: Spelling<N>,
  name: N,
  form: Form,
): void {
  spelling.names.push(name);
  const pattern = form.tokens
    .map(({ capital }) => (capital ? "A" : "a"))
    .join("");
  const alike = spelling.byCapitals.get(pattern);
  if (alike) {
    alike.names.push(name);
    alike.things &&= name.thing;
  } else {
    spelling.byCapitals.set(pattern, {
      form,
      names: [name],
      things: name.thing,
    });
  }
}

/** The words of a text from one on, each read once. */
class WordsAhead {
  private readonly ahead: Token[] = [];
  private from = 0;
  private read = 0;
  /** By the word, and the characters before the particle. */
  private readonly particles = new WeakMap<Token, Map<number, number>>();

  constructor(private readonly text: string) {}

  at(index: number): Token | null {
    while (this.ahead.length - this.from <= index) {
      const word = nextWord(this.text, this.read);
      if (!word) return null;
      this.read = word.end;
      this.ahead.push(tokenOf(this.text, word));
    }
    return this.ahead[this.from + index]!;
  }

  gapBefore(index: number): string {
    return gapKey(
      this.text.slice(this.at(index - 1)!.end, this.at(index)!.start),
    );
  }

  /** See particleStart. Many names can end at one word, so it is kept. */
  particleStart(index: number, length: number): number {
    const word = this.at(index)!;
    let starts = this.particles.get(word);
    if (!starts) this.particles.set(word, (starts = new Map()));
    let start = starts.get(length);
    if (start === undefined) {
      start = particleStart(this.text, word, length);
      starts.set(length, start);
    }
    return start;
  }

  advance(): void {
    this.from++;
    if (this.from === 1_000) {
      this.ahead.splice(0, this.from);
      this.from = 0;
    }
  }
}

/** The ends a word can be read without: none, and what Korean attaches. */
function particlesOf({ ascii, folded }: Token): string[] {
  if (ascii || !HANGUL.test(folded)) return NO_PARTICLE;
  const ends = [""];
  const longest = Math.min(LONGEST_PARTICLE, folded.length - 1);
  for (let length = 1; length <= longest; length++) {
    const end = folded.slice(-length);
    if (PARTICLES.has(end) && HANGUL.test(folded.slice(0, -length))) {
      ends.push(end);
    }
  }
  return ends;
}
const NO_PARTICLE = [""];

/**
 * Where the particle of a word starts in the text, which can write a syllable
 * as several letters; `length` counts the characters before it in `folded`.
 */
function particleStart(
  text: string,
  { start, end, folded }: Token,
  length: number,
): number {
  const particle = folded.slice(length);
  let at = end - particle.length;
  // An accent isn't compared, so a word with many of them is read only a few
  // times.
  while (
    at > start &&
    (isAccent(text[at]!) || fold(text.slice(at, end)) !== particle)
  ) {
    at--;
  }
  return at;
}

/** Of two matches from one word on: the first to start, the longest, the closest. */
const isCloser = <N extends SearchedName>(a: Match<N>, b: Match<N>) =>
  (a.start - b.start || b.end - a.end || a.rank - b.rank) < 0;

/**
 * Whether a name in a script without spaces isn't a part of a longer word,
 * where that can be told: katakana is written in runs, and a vowel sign
 * belongs to the letter before it.
 */
function isRunOfItsOwn(text: string, start: number, end: number): boolean {
  const before = text[start - 1] ?? "";
  const after = text[end] ?? "";
  if (KATAKANA.test(text[start]!) && KATAKANA.test(before)) return false;
  if (KATAKANA.test(text[end - 1]!) && KATAKANA.test(after)) return false;
  return !/\p{M}/u.test(after);
}

/**
 * The place where names with one ending are written, whose words were found:
 * those up to `last`, the last one read as `folded`, without a particle.
 */
function matchEnding<N extends SearchedName>(
  text: string,
  ending: Ending<N>,
  words: WordsAhead,
  last: number,
  folded: string,
): Match<N> | null {
  let { start } = words.at(0)!;
  let end = words.at(last)!.end;
  const attached = folded.length < words.at(last)!.folded.length;
  if (attached) end = words.particleStart(last, folded.length);
  const { lead, trail } = ending;
  if (lead) {
    start -= lead.length;
    if (start < 0 || gapKey(text.slice(start, words.at(0)!.start)) !== lead) {
      return null;
    }
  }
  if (trail) {
    if (gapKey(text.slice(end, end + trail.length)) !== trail) return null;
    end += trail.length;
  }
  const edges = edgesOf(text, start, end);
  if (edges === "inside") return null;

  const written = Array.from({ length: last + 1 }, (_, i) => words.at(i)!);
  const exact = written
    .map((word, i) => (attached && i === last ? folded : word.exact))
    .join("\n");
  const own = ending.own.get(exact);
  const plural = own ? undefined : ending.plural.get(exact);
  const spelling = own ?? plural ?? ending.any;
  const rank = own ? 0 : plural ? 1 : 2;

  const lowered = written.map((word) =>
    /^\p{Ll}/u.test(text.slice(word.start, word.start + 2)),
  );
  let sure = edges === "free" && rank < 2;
  const fitting: N[][] = [];
  for (const { form, names, things } of spelling.byCapitals.values()) {
    const { tokens, content } = form;
    const single = tokens.length - content === 1;
    const capitals = lowered.filter(
      (_, i) => i >= content && tokens[i]!.capital,
    );
    const inLowerCase = capitals.length > 0 && capitals.every(Boolean);
    if (inLowerCase && single && form.common) continue;
    fitting.push(names);
    if (
      inLowerCase ||
      (single && (form.common || form.short)) ||
      (form.plural && (single || !things))
    ) {
      sure = false;
    }
  }
  if (!fitting.length) return null;
  const names =
    fitting.length === spelling.byCapitals.size
      ? spelling.names
      : // Only names of one word are left out, and those have two patterns.
        fitting[0]!;
  return { start, end, names, sure, rank };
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
/** Where a link goes: "(address "title")", or "[1]" for a definition. */
const LINK_END =
  /\([^()]{0,2000}(?:\([^()]{0,500}\)[^()]{0,500})?\)|\[[^[\]]{0,200}\]/y;
const LINK_DEFINITION = /^ {0,3}\[(?!\^)[^[\]\n]{1,200}\]:[^\n]*$/gm;
const FOOTNOTE = /\[\^[^[\]\n]{1,200}\]/g;
/** A reference with a backslash before it shows its brackets. */
const ESCAPED_REFERENCE = /\\\[\[[^[\]\n]{0,1000}\]\]/g;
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
  const code =
    text.includes("`") || text.includes("~~~") ? codeRanges(text) : [];
  for (const [start, end] of code) spans.push({ start, end });
  if (/^(?: {4}| {0,3}\t)/m.test(text)) {
    // A long text can have more of them than a call takes arguments.
    for (const span of indentedCode(text)) spans.push(span);
  }
  if (text.includes("#")) add(HEADING);
  if (/^ {0,3}(?:=|-)/m.test(text)) add(UNDERLINED_HEADING);
  if (text.includes("]")) {
    const before = spans.length;
    if (text.includes("]:")) add(LINK_DEFINITION);
    // With a definition, "[Ilsa]" alone can be a link too.
    const defined = spans.length > before;
    if (defined || text.includes("](") || text.includes("][")) {
      for (const span of linkSpans(text, code, defined)) spans.push(span);
    }
    if (text.includes("[^")) add(FOOTNOTE);
    if (text.includes("\\[[")) add(ESCAPED_REFERENCE);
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

/**
 * Links and images with their text, which can hold brackets and line breaks,
 * but no empty line. `all` takes every pair of brackets for a link.
 */
function linkSpans(
  text: string,
  code: [number, number][],
  all: boolean,
): TextSpan[] {
  const spans: TextSpan[] = [];
  let open: number[] = [];
  let c = 0;
  for (const { 0: mark, index } of text.matchAll(
    /\\[^\n]|\n[ \t\r]*(?=\n)|[[\]]/g,
  )) {
    while (c < code.length && code[c]![1] <= index) c++;
    if (c < code.length && code[c]![0] <= index) continue;
    if (mark[0] === "\n") open = [];
    else if (mark === "[") open.push(index);
    else if (mark === "]") {
      const start = open.pop();
      if (start === undefined) continue;
      LINK_END.lastIndex = index + 1;
      const target = LINK_END.exec(text);
      if (target) spans.push({ start, end: LINK_END.lastIndex });
      else if (all) spans.push({ start, end: index + 1 });
    }
  }
  return spans;
}

/**
 * Lines that Markdown shows as code because they are indented: four columns
 * past the text around them, after an empty line. In a list, the text around
 * them is the list item's.
 */
function indentedCode(text: string): TextSpan[] {
  const spans: TextSpan[] = [];
  /** Where the text of each open list item starts. */
  const items: number[] = [];
  let afterGap = true;
  for (let start = 0; start < text.length;) {
    const lineEnd = text.indexOf("\n", start);
    const end = lineEnd === -1 ? text.length : lineEnd;
    const line = text.slice(start, end);
    const indent = indentOf(line);
    if (!line.trim()) {
      afterGap = true;
    } else {
      // Text that goes on in the next line needs no indent of its own.
      while (afterGap && items.length && indent < items.at(-1)!) items.pop();
      const around = items.at(-1) ?? 0;
      if (afterGap && indent >= around + 4) {
        // The line after it is code as well, so the gap stays.
        spans.push({ start, end });
      } else {
        const item = /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?=[ \t])/.exec(line);
        if (item) {
          while (items.length && indent < items.at(-1)!) items.pop();
          const mark = item[0].trim().length;
          const space = indentOf(line.slice(item[0].length));
          items.push(indent + mark + (space > 4 ? 1 : space));
        }
        afterGap = /^ {0,3}#{1,6}[ \t]/.test(line);
      }
    }
    start = end + 1;
  }
  return spans;
}

/** The columns before a line's text; a tab goes to the next fourth one. */
function indentOf(line: string): number {
  let columns = 0;
  for (const character of line) {
    if (character === " ") columns++;
    else if (character === "\t") columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

/** The parts of a text that no link may be written into. */
class Skipped {
  private readonly spans: TextSpan[];

  constructor(text: string) {
    this.spans = unlinkableSpans(text);
  }

  overlaps({ start, end }: TextSpan): boolean {
    let low = 0;
    let high = this.spans.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.spans[middle]!.end <= start) low = middle + 1;
      else high = middle;
    }
    return low < this.spans.length && this.spans[low]!.start < end;
  }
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
