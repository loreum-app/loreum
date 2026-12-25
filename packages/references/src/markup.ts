/*
 * Finds [[references]] and code in Markdown text. See index.ts for the syntax.
 */

export interface ParsedReference {
  /** Offset of the opening "[[". */
  start: number;
  /** Offset just past the closing "]]". */
  end: number;
  /** The target as written, between the brackets and before any "|". Trimmed. */
  target: string;
  /** Offsets of the trimmed target inside the text, so a rewrite can replace only it. */
  targetStart: number;
  targetEnd: number;
  /** Visible text after "|", or null when the target doubles as the text. */
  label: string | null;
}

const OPEN = "[[";
const CLOSE = "]]";

/**
 * Character ranges that markdown renders as code: fenced blocks (``` or ~~~)
 * and inline spans between matching backtick runs, sorted by start and never
 * overlapping. References inside them are literal text, so the API, the
 * index, and the renderer agree. Linear in the length of the text.
 */
export function codeRanges(text: string): [number, number][] {
  const fences: [number, number][] = [];
  const fence = /^ {0,3}(`{3,}|~{3,})[^\n]*$/gm;
  let open: { start: number; marker: string } | null = null;
  for (const m of text.matchAll(fence)) {
    const marker = m[1]!;
    const at = m.index ?? 0;
    if (!open) {
      open = { start: at, marker };
    } else if (
      marker[0] === open.marker[0] &&
      marker.length >= open.marker.length
    ) {
      fences.push([open.start, at + m[0].length]);
      open = null;
    }
  }
  if (open) fences.push([open.start, text.length]);

  // Backtick runs outside fences, in order (both lists are sorted).
  const runs: { at: number; length: number }[] = [];
  let f = 0;
  for (const m of text.matchAll(/`+/g)) {
    const at = m.index ?? 0;
    while (f < fences.length && fences[f]![1] <= at) f++;
    if (f < fences.length && fences[f]![0] <= at) continue;
    runs.push({ at, length: m[0].length });
  }

  // For each run, the next run of the same length, found in one backward pass.
  const next = new Array<number>(runs.length).fill(-1);
  const lastSeen = new Map<number, number>();
  for (let r = runs.length - 1; r >= 0; r--) {
    next[r] = lastSeen.get(runs[r]!.length) ?? -1;
    lastSeen.set(runs[r]!.length, r);
  }

  const ranges: [number, number][] = [];
  let r = 0;
  f = 0;
  while (r < runs.length) {
    const closer = next[r]!;
    if (closer === -1) {
      r++;
      continue;
    }
    const start = runs[r]!.at;
    const end = runs[closer]!.at + runs[closer]!.length;
    while (f < fences.length && fences[f]![1] <= start)
      ranges.push(fences[f++]!);
    ranges.push([start, end]);
    r = closer + 1;
  }
  while (f < fences.length) ranges.push(fences[f++]!);
  return ranges;
}

/** Finds every reference in `text`, in order, outside code. Linear time. */
export function parseReferences(text: string): ParsedReference[] {
  const code =
    text.includes("`") || text.includes("~~~") ? codeRanges(text) : [];
  const found: ParsedReference[] = [];
  let c = 0; // first code range that doesn't end before the cursor
  let close = -1; // a "]]" at or after the cursor, reused while still ahead
  let lineBreak = text.indexOf("\n"); // likewise for the next line break
  let i = 0;
  for (;;) {
    const open = text.indexOf(OPEN, i);
    if (open === -1) break;
    while (c < code.length && code[c]![1] <= open) c++;
    if (c < code.length && code[c]![0] <= open) {
      i = code[c]![1];
      continue;
    }
    if (open > 0 && text[open - 1] === "\\") {
      i = open + OPEN.length;
      continue;
    }
    if (close < open + OPEN.length) {
      close = text.indexOf(CLOSE, open + OPEN.length);
      if (close === -1) break;
    }

    // "[[a [[b]]": the outer pair never closes, so only the inner one links.
    const nested = text.lastIndexOf(OPEN, close - 1);
    if (nested > open) {
      i = nested;
      continue;
    }
    if (lineBreak !== -1 && lineBreak < open) {
      lineBreak = text.indexOf("\n", open);
    }
    const codeInside = c < code.length && code[c]![0] < close;
    if ((lineBreak !== -1 && lineBreak < close) || codeInside) {
      i = open + OPEN.length;
      continue;
    }

    const inner = text.slice(open + OPEN.length, close);
    const bar = inner.indexOf("|");
    const rawTarget = bar === -1 ? inner : inner.slice(0, bar);
    const target = rawTarget.trim();
    const label = bar === -1 ? null : inner.slice(bar + 1).trim() || null;
    if (target) {
      const targetStart = open + OPEN.length + rawTarget.indexOf(target);
      found.push({
        start: open,
        end: close + CLOSE.length,
        target,
        targetStart,
        targetEnd: targetStart + target.length,
        label,
      });
    }
    i = close + CLOSE.length;
  }
  return found;
}
