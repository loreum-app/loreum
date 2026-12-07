/**
 * References in Loreum body text, MediaWiki style:
 *
 *   [[Ilsa Vane]]                 links to whatever is named "Ilsa Vane"
 *   [[Ilsa Vane|her apprentice]]  same target, different visible text
 *   [[Location:Saltmere]]         a type prefix picks between same-named targets
 *   \[[not a link]]               a backslash keeps the brackets literal
 *
 * This module only parses text. Deciding what a target refers to (and whether
 * "Location:" is a type prefix or part of a name) needs the project's data, so
 * it happens in the API.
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

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "reference"; reference: ParsedReference };

export interface TargetParts {
  /**
   * Text before the first ":", when there is any. Whether it is a type prefix
   * or simply part of a name such as "Saga: Part One" depends on the project's
   * types, so callers decide.
   */
  prefix: string | null;
  /** The name after the prefix, or the whole target when there is no ":". */
  name: string;
}

const OPEN = "[[";
const CLOSE = "]]";
const ESCAPED_OPEN = "\\[[";

/**
 * Character ranges that markdown renders as code: fenced blocks (``` or ~~~)
 * and inline spans between matching backtick runs, sorted by start and never
 * overlapping. References inside them are literal text, so the API, the
 * index, and the renderer agree. Linear in the length of the text.
 */
function codeRanges(text: string): [number, number][] {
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

/** Splits text into plain runs and references, unescaping "\[[" in the runs. */
export function segments(text: string): Segment[] {
  const out: Segment[] = [];
  let cursor = 0;
  const pushText = (raw: string) => {
    if (!raw) return;
    out.push({ kind: "text", text: raw.split(ESCAPED_OPEN).join(OPEN) });
  };
  for (const reference of parseReferences(text)) {
    pushText(text.slice(cursor, reference.start));
    out.push({ kind: "reference", reference });
    cursor = reference.end;
  }
  pushText(text.slice(cursor));
  return out;
}

export function splitTarget(target: string): TargetParts {
  const colon = target.indexOf(":");
  if (colon === -1) return { prefix: null, name: target };
  const prefix = target.slice(0, colon).trim();
  const name = target.slice(colon + 1).trim();
  if (!prefix || !name) return { prefix: null, name: target };
  return { prefix, name };
}

/**
 * The form names are compared in: ASCII whitespace trimmed and collapsed to
 * single spaces, lower-cased, then Unicode NFC. The database side must match
 * step for step; see REFERENCE_KEY_SQL in the API.
 */
export function referenceKey(name: string): string {
  return name
    .replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, "")
    .replace(/[ \t\n\r\f\v]+/g, " ")
    .toLowerCase()
    .normalize("NFC");
}

/**
 * Whether an entity's old address is hidden from the public wiki because the
 * name the entity had at that address is now one of its secret names,
 * compared as references are (case and spacing ignored). `formerName` is null
 * for addresses recorded before names were kept. The API applies this when
 * resolving a slug, and the editor applies it to names as they are edited.
 */
export function formerNameIsSecret(
  formerName: string | null,
  secretNames: readonly string[],
): boolean {
  if (formerName === null) return false;
  const key = referenceKey(formerName);
  return secretNames.some((name) => referenceKey(name) === key);
}

/** Writes a reference back out. */
export function formatReference(target: string, label: string | null): string {
  return label ? `[[${target}|${label}]]` : `[[${target}]]`;
}

/**
 * Rewrites references in `text`. `replace` returns the new target for a
 * reference, or null to leave it untouched. Only the target text changes:
 * brackets, padding, the bar, and the label stay exactly as written.
 */
export function rewriteTargets(
  text: string,
  replace: (reference: ParsedReference) => string | null,
): string {
  let out = "";
  let cursor = 0;
  for (const reference of parseReferences(text)) {
    const next = replace(reference);
    if (next === null) continue;
    out += text.slice(cursor, reference.targetStart) + next;
    cursor = reference.targetEnd;
  }
  return out + text.slice(cursor);
}

/** A short excerpt around a reference, for "linked from" lists. */
export function snippetAround(
  text: string,
  reference: Pick<ParsedReference, "start" | "end">,
  radius = 80,
): string {
  const from = Math.max(0, reference.start - radius);
  const to = Math.min(text.length, reference.end + radius);
  const body = text.slice(from, to).replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${body}${to < text.length ? "…" : ""}`;
}
export { countWords } from "./word-count";
export * from "./relationship-labels";
export * from "./entity-life";
