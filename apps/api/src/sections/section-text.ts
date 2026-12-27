import { CLIENT_ID_PATTERN } from "@loreum/types";

/*
 * Secret sections in Markdown text. The text of a field holds a marker, a
 * line of its own, where each section belongs, and the section's words are
 * stored apart from it (TextSection). The functions here are pure: they
 * replace markers with words, and keep markers in place when someone who
 * can't see them saves the text.
 */

/** The fields that can hold sections, by the record that has them. */
export const SECTION_FIELDS = {
  Entity: ["description", "backstory", "notes"],
  LoreArticle: ["content"],
  TimelineEvent: ["description"],
} as const;

export type SectionModel = keyof typeof SECTION_FIELDS;

export function isSectionModel(model: string): model is SectionModel {
  return Object.hasOwn(SECTION_FIELDS, model);
}

export function sectionFieldsOf(model: SectionModel): readonly string[] {
  return SECTION_FIELDS[model];
}

/**
 * Whether only a world's authors read this text, whomever a section in it is
 * shared with. A section can still have readers there, from an earlier release
 * or from the text it was in before. It leaves such a text without them:
 * they could suddenly read it, and no author was shown that it is shared.
 */
export function isAuthorsOnlyText(model: string, field: unknown): boolean {
  return model === "Entity" && field === "notes";
}

/** In every marker, so a query for it finds the texts that hold sections. */
export const MARKER_WORD = "loreum:section";
const MARKER_LINE = /^\s*<!-- loreum:section ([a-z0-9]+) -->\s*$/;
/** Anything that reads as a marker, wherever it is and whatever its id. */
const MARKER_TEXT = /<!--[ \t]{0,20}loreum:section[^>\n]{0,100}>/g;

/** The line that stands for a section in its field's text. */
export function sectionMarker(id: string): string {
  return `<!-- ${MARKER_WORD} ${id} -->`;
}

/** Whether the text holds anything that reads as a marker. */
export function mentionsSection(text: string): boolean {
  return text.includes(MARKER_WORD);
}

function markerOf(line: string): string | null {
  const id = MARKER_LINE.exec(line)?.[1];
  return id !== undefined && CLIENT_ID_PATTERN.test(id) ? id : null;
}

/** The ids of the text's markers, in order, repeated ones included. */
export function markerIds(text: string | null | undefined): string[] {
  if (!text || !mentionsSection(text)) return [];
  return text.split(/\r?\n/).flatMap((line) => markerOf(line) ?? []);
}

/** The words of a section, or null for one the reader may not see. */
export type SectionWords = (id: string) => string | null | undefined;

const NOTHING: SectionWords = () => null;

const isBlank = (line: string) => line.trim() === "";

/**
 * The text with each marker replaced by its section's words. A marker whose
 * section `words` doesn't know is removed with its blank line, so the text
 * reads as if it had never been there. A repeated marker shows its section
 * once, and a marker inside a section shows nothing.
 */
export function composeSections(
  text: string,
  words: SectionWords = NOTHING,
): string {
  if (!mentionsSection(text)) return text;
  const lines = text.split("\n");
  const out: string[] = [];
  const shown = new Set<string>();
  for (let at = 0; at < lines.length;) {
    if (markerOf(lines[at]!) === null) {
      out.push(lines[at]!.replace(MARKER_TEXT, ""));
      at += 1;
      continue;
    }
    // A run of markers and the blank lines around them.
    while (out.length && isBlank(out.at(-1)!)) out.pop();
    const bodies: string[] = [];
    for (; at < lines.length; at += 1) {
      const id = markerOf(lines[at]!);
      if (id === null) {
        if (isBlank(lines[at]!)) continue;
        break;
      }
      if (shown.has(id)) continue;
      shown.add(id);
      const body = trimBlankLines(composeSections(words(id) ?? ""));
      if (body) bodies.push(body);
    }
    for (const body of bodies) {
      if (out.length) out.push("");
      out.push(body);
    }
    if (out.length && at < lines.length) out.push("");
  }
  return out.join("\n");
}

/**
 * The text with only the markers `keeps` accepts, each once. Another marker
 * is removed with its blank line, and the rest of the text stays as written.
 */
export function keepMarkers(
  text: string,
  keeps: (id: string) => boolean,
): string {
  const out: string[] = [];
  const kept = new Set<string>();
  let afterRemoved = false;
  for (const line of text.split("\n")) {
    const id = markerOf(line);
    if (id !== null && (kept.has(id) || !keeps(id))) {
      afterRemoved = true;
      continue;
    }
    // The blank line before the marker already ends the block above it.
    if (afterRemoved && isBlank(line) && (!out.length || isBlank(out.at(-1)!)))
      continue;
    afterRemoved = false;
    if (id !== null) kept.add(id);
    out.push(line);
  }
  if (afterRemoved) while (out.length && isBlank(out.at(-1)!)) out.pop();
  return out.join("\n");
}

/** The text without its markers, for places that show only the open text. */
export function withoutMarkers(text: string): string;
export function withoutMarkers(text: string | null): string | null;
export function withoutMarkers(text: string | null): string | null {
  return text === null ? null : composeSections(text);
}

function trimBlankLines(text: string): string {
  const lines = text.split("\n");
  let from = 0;
  let to = lines.length;
  while (from < to && isBlank(lines[from]!)) from += 1;
  while (to > from && isBlank(lines[to - 1]!)) to -= 1;
  return lines.slice(from, to).join("\n");
}

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/**
 * The text's blocks: runs of lines between blank lines, with a fenced code
 * block kept whole and each marker a block of its own. A fence that is never
 * closed counts as ordinary text.
 */
function blocksOf(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const blocks: string[] = [];
  let block: string[] = [];
  /** The shortest fence of each kind known to have no closing line. */
  const unclosed: Record<string, number> = {};
  const closingLine = (from: number, fence: string): number => {
    const kind = fence[0]!;
    if (fence.length >= (unclosed[kind] ?? Infinity)) return -1;
    for (let at = from + 1; at < lines.length; at += 1) {
      const match = FENCE.exec(lines[at]!);
      if (match && match[1]!.startsWith(fence) && match[2]!.trim() === "") {
        return at;
      }
    }
    unclosed[kind] = fence.length;
    return -1;
  };
  const end = () => {
    if (block.length) blocks.push(block.join("\n"));
    block = [];
  };
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (isBlank(line)) {
      end();
      continue;
    }
    const marker = markerOf(line);
    if (marker !== null) {
      end();
      blocks.push(sectionMarker(marker));
      continue;
    }
    const fence = FENCE.exec(line)?.[1];
    const close = fence ? closingLine(at, fence) : -1;
    if (close > at) {
      block.push(...lines.slice(at, close + 1));
      at = close;
    } else {
      block.push(line);
    }
  }
  end();
  return blocks;
}

/** Thrown when a save changes a section its writer may read but not change. */
export class SharedSectionChanged extends Error {}

export interface KeepSectionsInput {
  /** The text as stored, with its markers. */
  stored: string | null | undefined;
  /** The text as sent by someone who doesn't see every marker. */
  sent: string | null | undefined;
  /** The words of the sections the writer read as part of the text. */
  words?: SectionWords;
  /** Whether a marker the sent text lacks isn't to be put back. */
  dropped?: (id: string) => boolean;
}

/**
 * The sent text with the stored text's markers put back. A marker goes after
 * the block of text it followed, or after the nearest earlier block that is
 * still there, or at the start. Sections the writer could read must be in the
 * sent text unchanged and in order (SharedSectionChanged otherwise), and
 * become markers again.
 *
 * Text that reads the same as what the writer was shown is stored exactly as
 * it was. Any other text is stored with one blank line between blocks, whether
 * or not it has markers, so the writer can't find one by the blank lines they
 * get back.
 */
export function keepSections({
  stored,
  sent,
  words = NOTHING,
  dropped = () => false,
}: KeepSectionsInput): string {
  const before = stored ?? "";
  const after = sent ?? "";
  const sentIds = new Set(markerIds(after));
  /** Blocks the writer saw, with the shared section each belongs to. */
  const old: string[] = [];
  const shared: { id: string; from: number; to: number }[] = [];
  /** Markers the writer didn't see, by how many blocks come before them. */
  const unseen: { id: string; after: number }[] = [];
  const known = new Set<string>();
  let removed = false;
  let open: string[] = [];
  const endOpen = () => {
    old.push(...blocksOf(open.join("\n")));
    open = [];
  };
  for (const line of before.split(/\r?\n/)) {
    const id = markerOf(line);
    if (id === null) {
      open.push(line.replace(MARKER_TEXT, ""));
      continue;
    }
    endOpen();
    if (sentIds.has(id)) {
      old.push(sectionMarker(id));
      continue;
    }
    if (known.has(id) || dropped(id)) {
      removed = true;
      continue;
    }
    known.add(id);
    const body = blocksOf(composeSections(words(id) ?? ""));
    if (body.length) {
      shared.push({ id, from: old.length, to: old.length + body.length });
      old.push(...body);
    } else {
      unseen.push({ id, after: old.length });
    }
  }
  endOpen();

  const next = blocksOf(after);
  if (!removed && same(old, next)) return before;

  /** Where each old block is in the sent text; -1 when it is gone. */
  const place = new Array<number>(old.length).fill(-1);
  let oldAt = 0;
  let nextAt = 0;
  const matchUpTo = (oldEnd: number, nextEnd: number) => {
    for (const [from, to] of commonBlocks(
      old.slice(oldAt, oldEnd),
      next.slice(nextAt, nextEnd),
    )) {
      place[oldAt + from] = nextAt + to;
    }
  };
  for (const section of shared) {
    const body = old.slice(section.from, section.to);
    const found = indexOfRun(next, body, nextAt);
    if (found < 0) throw new SharedSectionChanged();
    matchUpTo(section.from, found);
    body.forEach((_, index) => {
      place[section.from + index] = found + index;
    });
    oldAt = section.to;
    nextAt = found + body.length;
  }
  matchUpTo(old.length, next.length);

  /** The markers to add before each sent block, and after the last. */
  const added = new Map<number, string[]>();
  let nearest = -1;
  let seen = 0;
  for (const { id, after: count } of unseen) {
    for (; seen < count; seen += 1) {
      if (place[seen]! >= 0) nearest = place[seen]!;
    }
    const at = nearest + 1;
    added.set(at, [...(added.get(at) ?? []), sectionMarker(id)]);
  }
  const sharedAt = new Map(
    shared.map((section) => [place[section.from]!, section]),
  );
  const out: string[] = [];
  for (let at = 0; at <= next.length;) {
    out.push(...(added.get(at) ?? []));
    if (at === next.length) break;
    const section = sharedAt.get(at);
    if (section) {
      out.push(sectionMarker(section.id));
      at += section.to - section.from;
    } else {
      out.push(next[at]!);
      at += 1;
    }
  }
  return out.join("\n\n");
}

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function indexOfRun(
  list: readonly string[],
  run: readonly string[],
  from: number,
): number {
  for (let at = from; at + run.length <= list.length; at += 1) {
    if (run.every((value, index) => list[at + index] === value)) return at;
  }
  return -1;
}

/**
 * Pairs of positions of blocks that both lists have in the same order. The
 * common start and end are paired first; between them, the first of several
 * equal blocks is paired with the first, the second with the second, and so
 * on, and the longest run of pairs in order is kept. The work grows with
 * n log n, so a long text can't hold up the server.
 */
function commonBlocks(
  a: readonly string[],
  b: readonly string[],
): [number, number][] {
  const pairs: [number, number][] = [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    pairs.push([start, start]);
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  const tail: [number, number][] = [];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
    tail.push([endA, endB]);
  }
  const positions = new Map<string, number[]>();
  for (let at = endB - 1; at >= start; at -= 1) {
    const list = positions.get(b[at]!);
    if (list) list.push(at);
    else positions.set(b[at]!, [at]);
  }
  const candidates: [number, number][] = [];
  for (let at = start; at < endA; at += 1) {
    const match = positions.get(a[at]!)?.pop();
    if (match !== undefined) candidates.push([at, match]);
  }
  return [...pairs, ...longestInOrder(candidates), ...tail.reverse()];
}

/** The longest subsequence of pairs whose second positions increase. */
function longestInOrder(pairs: [number, number][]): [number, number][] {
  /** The last pair of the best run of each length, by index. */
  const ends: number[] = [];
  const previous = new Array<number>(pairs.length).fill(-1);
  pairs.forEach(([, position], index) => {
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (pairs[ends[middle]!]![1] < position) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[index] = ends[low - 1]!;
    ends[low] = index;
  });
  const run: [number, number][] = [];
  for (let at = ends.at(-1) ?? -1; at >= 0; at = previous[at]!) {
    run.push(pairs[at]!);
  }
  return run.reverse();
}
