import { gapsBetween, matchSame } from "./sequence-matching.js";

/** Replaces before[from, to) with after[start, end). */
export interface TextEdit {
  from: number;
  to: number;
  start: number;
  end: number;
}

interface Token {
  text: string;
  at: number;
}

/** Words, runs of spaces, and every other character by itself. */
export function wordTokens(text: string): Token[] {
  return Array.from(
    text.matchAll(/[\p{L}\p{N}\p{M}]+|\s+|[^]/gu),
    ({ 0: word, index }) => ({ text: word, at: index }),
  );
}

/**
 * The edits that turn `before` into `after`, in order. Whole words are
 * replaced, except where one word became one other: then only the letters that
 * differ are. Mixing the letters of two words would lose part of both when
 * someone else changes one of them at the same time.
 */
export function diffText(before: string, after: string): TextEdit[] {
  if (before === after) return [];
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head] === after[head]) head++;
  let tail = 0;
  while (
    tail < shorter - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  // Leave the words at both ends of the difference whole.
  const whole = /[\p{L}\p{N}\p{M}\p{Cs}\s]/u;
  while (head > 0 && whole.test(before[head - 1]!)) {
    head--;
    if (/\s/.test(before[head]!) && !/\s/.test(before[head + 1] ?? "")) break;
  }
  while (tail > 0 && whole.test(before[before.length - tail]!)) {
    tail--;
    const at = before.length - tail - 1;
    if (/\s/.test(before[at]!) && !/\s/.test(before[at - 1] ?? "")) break;
  }

  const old = wordTokens(before.slice(head, before.length - tail));
  const now = wordTokens(after.slice(head, after.length - tail));
  const pairs = matchSame({
    before: old.length,
    after: now.length,
    same: (b, a) => old[b]!.text === now[a]!.text,
    beforeKey: (b) => old[b]!.text,
    afterKey: (a) => now[a]!.text,
    weight: (text) => (text.trim() ? text.length * 2 : 1),
  });
  return gapsBetween(pairs, old.length, now.length).map((gap) => {
    const place = (tokens: Token[], i: number, length: number) =>
      i < tokens.length ? head + tokens[i]!.at : length - tail;
    const edit = {
      from: place(old, gap.beforeFrom, before.length),
      to: place(old, gap.beforeTo, before.length),
      start: place(now, gap.afterFrom, after.length),
      end: place(now, gap.afterTo, after.length),
    };
    const oneWord =
      gap.beforeTo - gap.beforeFrom === 1 && gap.afterTo - gap.afterFrom === 1;
    return oneWord ? withinWord(before, after, edit) : edit;
  });
}

const isHighSurrogate = (char = "") => /[\uD800-\uDBFF]/.test(char);
const isLowSurrogate = (char = "") => /[\uDC00-\uDFFF]/.test(char);

/** An edit of one word without the letters that stay. */
function withinWord(before: string, after: string, edit: TextEdit): TextEdit {
  const { from, to, start, end } = edit;
  const shorter = Math.min(to - from, end - start);
  let head = 0;
  while (head < shorter && before[from + head] === after[start + head]) head++;
  // Yjs breaks a character whose two halves are separated.
  if (head > 0 && isHighSurrogate(before[from + head - 1])) head--;
  let tail = 0;
  while (
    tail < shorter - head &&
    before[to - 1 - tail] === after[end - 1 - tail]
  )
    tail++;
  if (tail > 0 && isLowSurrogate(before[to - tail])) tail--;
  return {
    from: from + head,
    to: to - tail,
    start: start + head,
    end: end - tail,
  };
}

/** Where the place `at` in the new text is in the old one. */
export function placeBefore(edits: readonly TextEdit[], at: number): number {
  let shift = 0;
  for (const { from, to, start, end } of edits) {
    if (at < start) break;
    if (at === start) return from;
    if (at <= end) return to;
    shift = to - end;
  }
  return at + shift;
}
