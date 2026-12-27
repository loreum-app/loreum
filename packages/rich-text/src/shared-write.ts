import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import {
  prosemirrorToYXmlFragment,
  updateYFragment,
  type BindingMetadata,
} from "@tiptap/y-tiptap";
import {
  Doc,
  XmlElement,
  XmlText,
  type Transaction,
  type XmlFragment,
} from "yjs";
import { matchBlocks } from "./block-matching.js";
import { MARK_ATTRIBUTES } from "./inline-marks.js";
import { asReadBack, isPlainText } from "./markdown.js";
import { gapsBetween, matchSame, type Pair } from "./sequence-matching.js";
import { readElement, runsOf, type TextRun } from "./shared-content.js";
import { unsavedAround, type Unsaved } from "./shared-unsaved.js";
import { diffText, placeBefore, wordTokens } from "./text-diff.js";

/*
 * Writing a changed text into a shared document. Other authors may be typing
 * in any element of it, so an element is changed only where its block did,
 * down to the words, and is never used for another block:
 *
 * - an element that was deleted takes what is typed in it at that moment with
 *   it, so an element is deleted only when its block is gone;
 * - an element that was reused for another block would show those words there,
 *   and in a secret section that would show them to other people.
 *
 * The binding's own writer pairs changed blocks by their position, which does
 * both. A text element is never deleted while its block remains, and texts
 * that end up next to each other are read as one.
 */

export interface WriteOptions {
  /** The nodes the elements stood for before, when the caller knows them. */
  meta?: BindingMetadata;
  /**
   * The content was read from Markdown, which can't hold everything. Empty
   * paragraphs between blocks, and line breaks that were saved as nothing or
   * as a space, stay where they are.
   */
  fromMarkdown?: boolean;
  /** What authors changed since the state that the fragment holds. */
  unsaved?: Unsaved | null;
}

type SharedNode = XmlElement | XmlText;

interface Writer {
  doc: Doc;
  transaction: Transaction;
  schema: Schema;
  meta: BindingMetadata;
  fromMarkdown: boolean;
  unsaved: Unsaved | null;
}

/** Makes `parent`, which must be part of a document, hold `node`'s content. */
export function writeShared(
  parent: XmlFragment,
  node: PMNode,
  { meta, fromMarkdown = false, unsaved = null }: WriteOptions = {},
): void {
  const { doc } = parent;
  if (!doc) throw new Error("The fragment must belong to a Yjs document");
  const { schema } = node.type;
  const used = meta ?? { mapping: new Map(), isOMark: new Map() };
  // Read everything first, so that a document that can't be read isn't changed.
  for (const child of parent.toArray())
    if (child instanceof XmlElement) readElement(child, schema, used.mapping);
  doc.transact((transaction) => {
    writeBlocks(
      { doc, transaction, schema, meta: used, fromMarkdown, unsaved },
      parent,
      node,
    );
  });
}

function remove({ transaction, meta }: Writer, shared: SharedNode) {
  meta.mapping.delete(shared);
  shared._item!.delete(transaction);
}

function insertNode(
  { doc, meta }: Writer,
  parent: XmlFragment,
  previous: SharedNode | null,
  node: PMNode,
): XmlElement {
  const element = new XmlElement(node.type.name);
  parent.insertAfter(previous, [element]);
  updateYFragment(doc, element, node, meta);
  return element;
}

const isEmptyParagraph = (node: PMNode) =>
  node.type.name === "paragraph" && node.childCount === 0;

/**
 * Whether Markdown has no form for the child of `parent` at `index`. The
 * paragraph that a list item starts with, or a table cell holds, is needed.
 */
function isInvisible(parent: PMNode, child: PMNode, index: number): boolean {
  if (!isEmptyParagraph(child)) return false;
  if (parent.type.name === "listItem") return index > 0;
  return !["tableCell", "tableHeader"].includes(parent.type.name);
}

interface Block {
  shared: XmlElement;
  node: PMNode;
  /** The node as the text that is written would have it if it is unchanged. */
  saved: PMNode;
}

/** Where the spaces and line breaks at the end of a line start. */
function startOfEnd(line: PMNode): number {
  let start = line.content.size;
  if (line.type.spec.code) return start;
  for (let i = line.childCount - 1; i >= 0; i--) {
    const child = line.child(i);
    if (child.type.name !== "hardBreak" && !isPlainText(child)) break;
    const words = child.text?.replace(/[ \t]+$/, "").length ?? 0;
    start -= child.nodeSize - words;
    if (words) break;
  }
  return start;
}

/**
 * `line` with the spaces and line breaks at the end of `before`, which its
 * author may be about to type after. Markdown has no form for them, so a line
 * read from it lacks them whether or not they were deleted.
 */
function withEndOf(line: PMNode, before: PMNode): PMNode {
  if (startOfEnd(line) < line.content.size) return line;
  const start = startOfEnd(before);
  const end = before.content.cut(start);
  // Spaces after a reference that takes the place of words would put it after
  // what the author types next.
  const last = line.lastChild;
  const isNewNode =
    last && !last.isText && !before.content.cut(0, start).lastChild?.eq(last);
  if (isNewNode && end.firstChild?.isText && end.childCount === 1) return line;
  return line.copy(line.content.append(end));
}

function writeBlocks(writer: Writer, parent: XmlFragment, node: PMNode) {
  const { schema, meta } = writer;
  let before: Block[] = [];
  for (const child of parent.toArray()) {
    if (child instanceof XmlElement) {
      const block = readElement(child, schema, meta.mapping);
      const saved = writer.fromMarkdown ? asReadBack(block, node) : block;
      before.push({ shared: child, node: block, saved });
    } else remove(writer, child as SharedNode);
  }
  const { length } = before;
  let after = [...node.content.content];
  if (writer.fromMarkdown) {
    const visible = (child: PMNode, i: number) => !isInvisible(node, child, i);
    before = before.filter((child, i) => visible(child.saved, i));
    const shown = after.filter(visible);
    // An empty text still needs a paragraph, unless one stays.
    if (shown.length || before.length < length) after = shown;
  }

  const nodes = before.map((child) => child.saved);
  const pairs = new Map(
    matchBlocks(nodes, after, {
      inColumns:
        node.type.name === "tableRow" && before.length === after.length,
    }).map(([b, a]) => [a, before[b]!]),
  );
  const kept = new Set(pairs.values());
  for (const child of before)
    if (!kept.has(child)) remove(writer, child.shared);

  let previous: XmlElement | null = null;
  after.forEach((child, i) => {
    const pair = pairs.get(i);
    if (pair && (pair.saved === pair.node || !pair.saved.eq(child)))
      updateElement(writer, pair.shared, pair.node, child);
    previous = pair?.shared ?? insertNode(writer, parent, previous, child);
  });
}

function updateElement(
  writer: Writer,
  element: XmlElement,
  before: PMNode,
  after: PMNode,
) {
  writer.meta.mapping.set(element, after);
  if (before === after || before.eq(after)) return;
  for (const [name, value] of Object.entries(after.attrs)) {
    if (sameValue(before.attrs[name], value)) continue;
    if (value === null || value === undefined) element.removeAttribute(name);
    else element.setAttribute(name, value as string);
  }
  if (before.content.eq(after.content)) return;
  if (after.isTextblock) {
    const line = writer.fromMarkdown ? withEndOf(after, before) : after;
    writeInline(writer, element, line);
  } else writeBlocks(writer, element, after);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const [one, two] = [a as Record<string, unknown>, b as typeof a & object];
  const names = Object.keys(one);
  return (
    names.length === Object.keys(two).length &&
    names.every((name) =>
      sameValue(one[name], (two as Record<string, unknown>)[name]),
    )
  );
}

// ── The content of a paragraph, heading or code block ──

/** A line is a list of these: texts, with single nodes between them. */
interface Atom<T> {
  node: PMNode;
  shared: T;
}

interface Line<T, A> {
  /** One more than there are atoms: the text before, between and after them. */
  texts: T[];
  atoms: Atom<A>[];
}

/** The texts and nodes that are in the shared line now. */
function sharedLine(
  { schema, meta }: Writer,
  parent: XmlElement,
): Line<XmlText[], XmlElement> {
  const line: Line<XmlText[], XmlElement> = { texts: [[]], atoms: [] };
  for (const child of parent.toArray()) {
    if (child instanceof XmlText) line.texts.at(-1)!.push(child);
    else if (child instanceof XmlElement) {
      const node = readElement(child, schema, meta.mapping);
      line.atoms.push({ node, shared: child });
      line.texts.push([]);
    }
  }
  return line;
}

/** The texts, as Yjs holds them, and the nodes that the line should have. */
function wantedLine(node: PMNode): Line<TextRun[], null> {
  const line: Line<TextRun[], null> = { texts: [[]], atoms: [] };
  // The binding decides how the marks of a text are stored.
  const written = new Doc().getXmlFragment();
  prosemirrorToYXmlFragment(node, written);
  for (const child of written.toArray())
    if (child instanceof XmlText) line.texts.at(-1)!.push(...runsOf(child));
    else line.texts.push([]);
  node.forEach((child) => {
    if (!child.isText) line.atoms.push({ node: child, shared: null });
  });
  return line;
}

/** Words, and in between the nodes, of a line. */
function lineTokens(texts: string[], atoms: Atom<unknown>[]) {
  const tokens: { key: string; atom: number | null }[] = [];
  texts.forEach((text, i) => {
    for (const word of wordTokens(text))
      tokens.push({ key: word.text, atom: null });
    const atom = atoms[i];
    if (!atom) return;
    const attrs = Object.entries(atom.node.attrs).filter(
      ([name]) => !MARK_ATTRIBUTES.has(name),
    );
    const plain = JSON.stringify([atom.node.type.name, attrs]);
    tokens.push({ key: `\n${plain}`, atom: i });
  });
  return tokens;
}

const stringOf = (texts: readonly XmlText[]) =>
  texts.flatMap((text) => runsOf(text).map(({ insert }) => insert)).join("");

const wantedString = (runs: readonly TextRun[]) =>
  runs.map(({ insert }) => insert).join("");

/** Which node of the changed line is which one of the line before. */
function matchAtoms(
  before: Line<XmlText[], XmlElement>,
  after: Line<TextRun[], null>,
): Pair[] {
  if (!before.atoms.length || !after.atoms.length) return [];
  const old = lineTokens(before.texts.map(stringOf), before.atoms);
  const now = lineTokens(after.texts.map(wantedString), after.atoms);
  const same = matchSame({
    before: old.length,
    after: now.length,
    same: (b, a) => old[b]!.key === now[a]!.key,
    beforeKey: (b) => old[b]!.key,
    afterKey: (a) => now[a]!.key,
    weight: (key) => key.trim().length + 1,
  });
  const pairs = same.flatMap(([b, a]): Pair[] => {
    const [from, to] = [old[b]!.atom, now[a]!.atom];
    return from === null || to === null ? [] : [[from, to]];
  });
  // A node that took another one's place, such as a renamed reference.
  for (const gap of gapsBetween(same, old.length, now.length)) {
    const atomsIn = (tokens: typeof old, from: number, to: number) =>
      tokens.slice(from, to).flatMap(({ atom }) => atom ?? []);
    const from = atomsIn(old, gap.beforeFrom, gap.beforeTo);
    const to = atomsIn(now, gap.afterFrom, gap.afterTo);
    if (from.length !== to.length) continue;
    from.forEach((b, i) => {
      if (before.atoms[b]!.node.type === after.atoms[to[i]!]!.node.type)
        pairs.push([b, to[i]!]);
    });
  }
  return pairs.sort(([a], [b]) => a - b);
}

function writeInline(writer: Writer, parent: XmlElement, node: PMNode) {
  const before = sharedLine(writer, parent);
  const after = wantedLine(node);
  const pairs = matchAtoms(before, after);
  const kept = new Set(pairs.map(([b]) => b));
  before.atoms.forEach(({ shared }, b) => {
    if (!kept.has(b)) remove(writer, shared);
  });
  let previous: SharedNode | null = null;
  let [b, a] = [0, 0];
  const end: Pair = [before.atoms.length, after.atoms.length];
  for (const [nextB, nextA] of [...pairs, end]) {
    previous = writeStretch(
      writer,
      parent,
      previous,
      before.texts.slice(b, nextB + 1).flat(),
      {
        texts: after.texts.slice(a, nextA + 1),
        atoms: after.atoms.slice(a, nextA),
      },
    );
    const atom = before.atoms[nextB];
    if (atom) {
      updateElement(writer, atom.shared, atom.node, after.atoms[nextA]!.node);
      previous = atom.shared;
    }
    [b, a] = [nextB + 1, nextA + 1];
  }
}

/**
 * Makes the texts between two kept nodes hold `wanted`, adding its nodes.
 * Returns the last element of the stretch.
 */
function writeStretch(
  writer: Writer,
  parent: XmlElement,
  start: SharedNode | null,
  texts: XmlText[],
  wanted: Line<TextRun[], null>,
): SharedNode | null {
  let previous = start;
  let rest = texts;
  const edits = wanted.atoms.length
    ? diffText(stringOf(texts), wanted.texts.map(wantedString).join(""))
    : [];
  let place = 0;
  let done = 0;
  wanted.texts.forEach((runs, i) => {
    let own = rest;
    const atom = wanted.atoms[i];
    if (atom) {
      place += wantedString(runs).length;
      const at = placeBefore(edits, place);
      [own, rest] = splitTexts(writer, parent, rest, at - done);
      done = at;
    }
    previous = writeTexts(parent, previous, own, runs);
    if (atom) previous = insertNode(writer, parent, previous, atom.node);
  });
  return previous;
}

/**
 * Divides texts at a place. A character can't move to another text in Yjs, and
 * a node can only be between two texts, so one side of a text that the place
 * is in has to be copied and deleted. Words that someone types in that side
 * meanwhile end up beside the other one, and two authors who both copy the
 * same words add them twice. So the side with the fewest unsaved changes is
 * copied, and of two without any the shorter one.
 */
function splitTexts(
  { unsaved }: Writer,
  parent: XmlElement,
  texts: XmlText[],
  place: number,
): [XmlText[], XmlText[]] {
  let left = place;
  for (const [i, text] of texts.entries()) {
    const { length } = text;
    if (left >= length && (left > 0 || length === 0)) {
      left -= length;
      continue;
    }
    if (left === 0) return [texts.slice(0, i), texts.slice(i)];
    const changes = unsaved
      ? unsavedAround(unsaved, text, left)
      : { before: 0, after: 0 };
    const copiesStart =
      changes.before === changes.after
        ? left < length - left
        : changes.before < changes.after;
    const [from, to] = copiesStart ? [0, left] : [left, length];
    const moved = new XmlText();
    moved.applyDelta(
      slice(runsOf(text), from, to).map(({ insert, attributes = {} }) => ({
        insert,
        attributes,
      })),
    );
    text.delete(from, to - from);
    if (copiesStart) parent.insert(parent.toArray().indexOf(text), [moved]);
    else parent.insertAfter(text, [moved]);
    const halves = copiesStart ? [moved, text] : [text, moved];
    return [
      [...texts.slice(0, i), halves[0]!],
      [halves[1]!, ...texts.slice(i + 1)],
    ];
  }
  return [texts, []];
}

/** Makes neighbouring texts hold `runs`. Returns the last element. */
function writeTexts(
  parent: XmlElement,
  previous: SharedNode | null,
  texts: XmlText[],
  runs: TextRun[],
): SharedNode | null {
  if (!texts.length) {
    if (!runs.length) return previous;
    const text = new XmlText();
    text.applyDelta(runs);
    parent.insertAfter(previous, [text]);
    return text;
  }
  const edits = diffText(stringOf(texts), wantedString(runs));
  // From the end, so that the places before an edit stay right.
  for (const { from, to, start, end } of edits.reverse()) {
    let offset = 0;
    let target = { text: texts[0]!, at: 0 };
    for (const text of texts) {
      const { length } = text;
      const [first, last] = [
        Math.max(from, offset),
        Math.min(to, offset + length),
      ];
      if (from > offset) target = { text, at: Math.min(from - offset, length) };
      if (last > first) text.delete(first - offset, last - first);
      offset += length;
      if (offset >= to && offset >= from) break;
    }
    let { at } = target;
    for (const { insert, attributes } of slice(runs, start, end)) {
      target.text.insert(at, insert, attributes ?? {});
      at += insert.length;
    }
  }
  formatTexts(texts, runs);
  return texts.at(-1)!;
}

function slice(runs: readonly TextRun[], start: number, end: number) {
  const out: TextRun[] = [];
  let at = 0;
  for (const { insert, attributes } of runs) {
    const part = insert.slice(Math.max(0, start - at), Math.max(0, end - at));
    if (part) out.push({ insert: part, attributes });
    at += insert.length;
  }
  return out;
}

/** Changes only the marks that differ, where they do. */
function formatTexts(texts: readonly XmlText[], runs: readonly TextRun[]) {
  let run = 0;
  let used = 0;
  for (const text of texts) {
    const changes: [number, number, Record<string, unknown>][] = [];
    let at = 0;
    for (const { insert, attributes: before = {} } of runsOf(text)) {
      let left = insert.length;
      while (left > 0) {
        const wanted = runs[run]!;
        const length = Math.min(left, wanted.insert.length - used);
        const after = wanted.attributes ?? {};
        const names = new Set([...Object.keys(before), ...Object.keys(after)]);
        const changed = [...names]
          .filter((name) => !sameValue(before[name], after[name]))
          .map((name) => [name, after[name] ?? null]);
        if (changed.length)
          changes.push([at, length, Object.fromEntries(changed)]);
        at += length;
        left -= length;
        used += length;
        if (used === wanted.insert.length) [run, used] = [run + 1, 0];
      }
    }
    for (const [from, length, marks] of changes)
      text.format(from, length, marks);
  }
}
