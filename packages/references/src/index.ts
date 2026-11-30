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

/** Finds every reference in `text`, in order. */
export function parseReferences(text: string): ParsedReference[] {
  const found: ParsedReference[] = [];
  let i = 0;
  while (i < text.length) {
    if (text.startsWith(ESCAPED_OPEN, i)) {
      i += ESCAPED_OPEN.length;
      continue;
    }
    if (!text.startsWith(OPEN, i)) {
      i += 1;
      continue;
    }
    const close = text.indexOf(CLOSE, i + OPEN.length);
    if (close === -1) break;
    const inner = text.slice(i + OPEN.length, close);

    // "[[a [[b]]": the outer pair never closes, so only the inner one links.
    const nested = inner.lastIndexOf(OPEN);
    if (nested !== -1) {
      i += OPEN.length + nested;
      continue;
    }
    if (inner.includes("\n")) {
      i += OPEN.length;
      continue;
    }

    const bar = inner.indexOf("|");
    const target = (bar === -1 ? inner : inner.slice(0, bar)).trim();
    const label = bar === -1 ? null : inner.slice(bar + 1).trim() || null;
    if (target) {
      found.push({ start: i, end: close + CLOSE.length, target, label });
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
 * The form names are compared in: Unicode-normalised, trimmed, inner
 * whitespace collapsed, lower-cased. The database side must match:
 * lower(regexp_replace(btrim(name), '\s+', ' ', 'g')).
 */
export function referenceKey(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Writes a reference back out. */
export function formatReference(target: string, label: string | null): string {
  return label ? `[[${target}|${label}]]` : `[[${target}]]`;
}

/**
 * Rewrites references in `text`. `replace` returns the new target for a
 * reference, or null to leave it untouched. Labels are kept.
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
    out += text.slice(cursor, reference.start);
    out += formatReference(next, reference.label);
    cursor = reference.end;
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
