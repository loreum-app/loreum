import { Extension, Node } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type {
  Node as PMNode,
  NodeType,
  ResolvedPos,
  Schema,
} from "@tiptap/pm/model";
import { DOMParser as DocumentParser, Fragment, Slice } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { handlePaste as pasteCells } from "@tiptap/pm/tables";
import { ReplaceAroundStep, dropPoint } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { newSectionId } from "./section-markers.js";

/*
 * Secret sections in the editor: whole blocks at the top level of a text
 * that only some people may read. They don't nest.
 *
 * Text leaves a section in two ways only: the author makes the section
 * ordinary text, or moves the text out, and then it stays secret in a section
 * of its own. Two places keep that rule:
 *
 * - filterTransaction refuses an edit after which any text that was in the
 *   document before is in another section, or is no longer in one. It covers
 *   every command, so a command needs its own handling of a section's edge
 *   only to do something better than nothing.
 * - Text that is pasted or dropped is new to the document, so the filter can't
 *   tell where it came from. What is taken from a section carries the section
 *   with it, and placeSlice decides where it goes and puts it there, in one
 *   transaction. ProseMirror's own paste and drop never get it.
 */

export const SECTION = "restrictedSection";
export const MISSING_SECTION = "missingSection";

export interface SecretSectionAttributes {
  id: string;
  /** Null until the section is saved. */
  grantCount: number | null;
}

/** Blocks that only some people may read, held by a marker in the Markdown. */
export const SecretSection = Node.create({
  name: SECTION,
  content: "block+",
  isolating: true,

  addAttributes() {
    return { id: { default: "" }, grantCount: { default: null } };
  },

  parseHTML() {
    return [
      {
        tag: "section[data-secret-section]",
        getAttrs: (el) => {
          const count = el.getAttribute("data-grant-count");
          return {
            id: el.getAttribute("data-secret-section") ?? "",
            grantCount: count === null ? null : Number(count),
          };
        },
      },
    ];
  },

  renderHTML({ node }) {
    const { id, grantCount } = node.attrs as SecretSectionAttributes;
    return [
      "section",
      {
        "data-secret-section": id,
        ...(grantCount === null ? {} : { "data-grant-count": grantCount }),
      },
      0,
    ];
  },
});

/** A marker the record has no section for, kept until the author removes it. */
export const MissingSection = Node.create({
  name: MISSING_SECTION,
  atom: true,

  addAttributes() {
    return { id: { default: "" } };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-missing-section]",
        getAttrs: (el) => ({ id: el.getAttribute("data-missing-section") }),
      },
    ];
  },

  renderHTML({ node }) {
    return ["div", { "data-missing-section": node.attrs.id as string }];
  },

  renderText() {
    return "";
  },
});

function isSectionNode(node: PMNode): boolean {
  return node.type.name === SECTION || node.type.name === MISSING_SECTION;
}

/** The start of the section `$pos` is inside, or null outside one. */
function sectionStart($pos: ResolvedPos): number | null {
  return $pos.depth > 0 && $pos.node(1).type.name === SECTION
    ? $pos.before(1)
    : null;
}

// ── Making and unmaking ──

/** The top-level blocks the selection touches. */
function selectedBlocks(state: EditorState) {
  const { $from, $to } = state.selection;
  const first = $from.index(0);
  const last = Math.max(
    first,
    $to.depth === 0 ? $to.index(0) - 1 : $to.index(0),
  );
  let start = 0;
  let end = 0;
  const nodes: PMNode[] = [];
  state.doc.forEach((node, offset, index) => {
    if (index === first) start = offset;
    if (index < first || index > last) return;
    end = offset + node.nodeSize;
    nodes.push(node);
  });
  return { start, end, nodes };
}

export function canMakeSection(state: EditorState): boolean {
  const { nodes } = selectedBlocks(state);
  return nodes.length > 0 && !nodes.some(isSectionNode);
}

/** Wraps the selected blocks in a new section, or null when they hold one. */
export function makeSection(state: EditorState): Transaction | null {
  if (!canMakeSection(state)) return null;
  const { start, end } = selectedBlocks(state);
  const id = newSectionId();
  const wrapper = state.schema.nodes[SECTION]!.create({ id });
  return state.tr
    .step(
      new ReplaceAroundStep(
        start,
        end,
        start,
        end,
        new Slice(Fragment.from(wrapper), 0, 0),
        1,
        true,
      ),
    )
    .setMeta(sectionsKey, { known: [id] } satisfies SectionsMeta)
    .scrollIntoView();
}

/** Puts a section's blocks back into the text, for everyone to read. */
export function makeOrdinary(state: EditorState, start: number): Transaction {
  const end = start + state.doc.nodeAt(start)!.nodeSize;
  return state.tr
    .step(
      new ReplaceAroundStep(
        start,
        end,
        start + 1,
        end - 1,
        Slice.empty,
        0,
        true,
      ),
    )
    .setMeta(sectionsKey, {} satisfies SectionsMeta);
}

/** The start of the section the selection is in, or null. */
export function selectedSection(state: EditorState): number | null {
  const { $from, $to } = state.selection;
  const start = sectionStart($from);
  if (start !== null && start === sectionStart($to)) return start;
  return $from.nodeAfter?.type.name === SECTION &&
    $from.pos + $from.nodeAfter.nodeSize === $to.pos
    ? $from.pos
    : null;
}

// ── Edits across an edge ──

/**
 * The part of a range that is on the side of a section's edge where the range
 * begins, for a command that replaces the range with one piece of text.
 */
export function onOneSide(
  doc: PMNode,
  range: { from: number; to: number },
): { from: number; to: number } {
  let { from, to } = range;
  if (doc.resolve(from).depth === 0) {
    // A selected section, or a gap between blocks: begin at its first text.
    from = Math.min(Selection.near(doc.resolve(from), 1).from, to);
  }
  const start = sectionStart(doc.resolve(from));
  let edge: number | null = null;
  if (start !== null) edge = start + doc.nodeAt(start)!.nodeSize - 1;
  else
    doc.forEach((node, offset) => {
      if (edge === null && offset >= from && isSectionNode(node)) edge = offset;
    });
  if (edge !== null && edge < to) {
    to = Selection.findFrom(doc.resolve(edge), -1, true)?.to ?? from;
  }
  return { from, to: Math.max(from, to) };
}

/** Whether the selection has one end inside a section the other end is outside. */
function crossesEdge(state: EditorState): boolean {
  const { $from, $to, empty } = state.selection;
  return !empty && sectionStart($from) !== sectionStart($to);
}

/**
 * Deletes a selection that crosses the edge of a section, keeping what is
 * left inside and outside apart. Null when it crosses none.
 */
export function deleteAcrossSections(state: EditorState): Transaction | null {
  if (!crossesEdge(state)) return null;
  const { from, to } = state.selection;
  const { tr, doc } = state;

  // Stretches of ordinary blocks, and the sections between them.
  const stretches: { start: number; end: number; section: boolean }[] = [];
  doc.forEach((node, start) => {
    const end = start + node.nodeSize;
    if (end <= from || start >= to) return;
    const section = node.type.name === SECTION;
    const previous = stretches.at(-1);
    if (previous && !previous.section && !section) previous.end = end;
    else stretches.push({ start, end, section });
  });

  for (const { start, end, section } of stretches.reverse()) {
    if (!section) {
      tr.deleteRange(Math.max(from, start), Math.min(to, end));
      continue;
    }
    const first = Selection.findFrom(doc.resolve(start + 1), 1)?.from ?? start;
    const last = Selection.findFrom(doc.resolve(end - 1), -1)?.to ?? end;
    if (from <= first && to >= last) tr.delete(start, end);
    else tr.deleteRange(Math.max(from, first), Math.min(to, last));
  }
  const at = tr.doc.resolve(
    Math.min(tr.mapping.map(from), tr.doc.content.size),
  );
  return tr.setSelection(Selection.near(at, -1)).scrollIntoView();
}

/** The id of the section `$pos` is inside, or null in ordinary text. */
function sectionAt($pos: ResolvedPos): string | null {
  return sectionStart($pos) === null ? null : ($pos.node(1).attrs.id as string);
}

/** A stretch of a document that a transaction kept, and how far it moved. */
interface Kept {
  from: number;
  to: number;
  moved: number;
}

function keptStretches(tr: Transaction): Kept[] {
  let kept: Kept[] = [{ from: 0, to: tr.before.content.size, moved: 0 }];
  for (const map of tr.mapping.maps) {
    const next: Kept[] = [];
    for (const stretch of kept) {
      // Positions in the document this step was applied to.
      let from = stretch.from + stretch.moved;
      const to = stretch.to + stretch.moved;
      let moved = 0;
      const keep = (end: number) => {
        if (end > from)
          next.push({
            from: from - stretch.moved,
            to: end - stretch.moved,
            moved: stretch.moved + moved,
          });
      };
      map.forEach((oldStart, oldEnd, _newStart, newEnd) => {
        keep(Math.min(oldStart, to));
        from = Math.max(from, oldEnd);
        moved = newEnd - oldEnd;
      });
      keep(to);
    }
    kept = next;
  }
  return kept;
}

/**
 * Whether text that a transaction keeps ends up in another section than it
 * was in, or goes in or out of one. The content of each kept stretch is
 * unchanged, so one piece of it tells where all of it is.
 */
export function movesAcrossEdge(tr: Transaction): boolean {
  const kept = keptStretches(tr);
  let moves = false;
  tr.before.forEach((block, start) => {
    const home =
      block.type.name === SECTION ? (block.attrs.id as string) : null;
    for (const { from, to, moved } of kept) {
      const first = Math.max(from, start);
      const last = Math.min(to, start + block.nodeSize);
      if (moves || first >= last) continue;
      let piece: number | null = null;
      tr.before.nodesBetween(first, last, (node, pos) => {
        if (piece !== null) return false;
        if (node.isLeaf && !isSectionNode(node)) piece = Math.max(pos, first);
        return true;
      });
      if (piece !== null)
        moves = sectionAt(tr.doc.resolve(piece + moved)) !== home;
    }
  });
  return moves;
}

// ── Pasting and dropping ──

function holdsSection(slice: Slice): boolean {
  let holds = false;
  slice.content.forEach((node) => {
    holds ||= isSectionNode(node);
  });
  return holds;
}

/**
 * Fits a slice to where it goes. Outside a section, one that came from a
 * section is closed, so that its text stays secret there. Inside another
 * section its blocks become part of that one.
 */
export function fitSlice(slice: Slice, intoSection: boolean): Slice {
  const { content, openStart, openEnd } = slice;
  const first = content.firstChild;
  const last = content.lastChild;
  if (!first || !last || !holdsSection(slice)) return slice;
  let missing = false;
  content.forEach((node) => {
    missing ||= node.type.name === MISSING_SECTION;
  });
  // A missing section can't be inside another one, so it goes after that one.
  if (!intoSection || missing) {
    return new Slice(closeFragment(content, openStart, openEnd), 0, 0);
  }
  const blocks: PMNode[] = [];
  content.forEach((node) => {
    if (node.type.name === SECTION) node.forEach((child) => blocks.push(child));
    else blocks.push(node);
  });
  const depth = (node: PMNode, open: number) =>
    node.type.name === SECTION ? Math.max(0, open - 1) : open;
  return new Slice(
    Fragment.from(blocks),
    depth(first, openStart),
    depth(last, openEnd),
  );
}

/** `content` with its cut-off ends completed, as valid whole nodes. */
function closeFragment(
  content: Fragment,
  openStart: number,
  openEnd: number,
): Fragment {
  const nodes: PMNode[] = [];
  content.forEach((node, _offset, index) => {
    const start = index === 0 ? openStart : 0;
    const end = index === content.childCount - 1 ? openEnd : 0;
    if (start <= 0 && end <= 0) {
      nodes.push(node);
      return;
    }
    const { contentMatch } = node.type;
    let inner = closeFragment(node.content, start - 1, end - 1);
    inner = (contentMatch.fillBefore(inner) ?? Fragment.empty).append(inner);
    const rest = contentMatch
      .matchFragment(inner)
      ?.fillBefore(Fragment.empty, true);
    nodes.push(node.copy(rest ? inner.append(rest) : inner));
  });
  return Fragment.from(nodes);
}

/** `content` as top-level blocks of a text. */
function topLevelBlocks(schema: Schema, content: Fragment): PMNode[] {
  const match = schema.nodes.doc!.contentMatch;
  const groups: { wrappers: readonly NodeType[]; nodes: PMNode[] }[] = [];
  content.forEach((node) => {
    const wrappers = match.findWrapping(node.type);
    if (!wrappers) return;
    const previous = groups.at(-1);
    // Neighbouring words, list items or table rows share one wrapper.
    if (
      previous &&
      previous.wrappers.length > 0 &&
      previous.wrappers.length === wrappers.length &&
      previous.wrappers.every((type, i) => type === wrappers[i])
    )
      previous.nodes.push(node);
    else groups.push({ wrappers, nodes: [node] });
  });
  return groups.flatMap(({ wrappers, nodes }) =>
    [...wrappers]
      .reverse()
      .reduce((inner, type) => [type.create(null, inner)], nodes),
  );
}

/**
 * A copied or dragged slice with the section it was taken from around it.
 * ProseMirror includes that for selected text; a selected image, link to a
 * record, or group of table cells comes without what is around it.
 */
function withItsSection(slice: Slice, { doc, selection }: EditorState): Slice {
  const node = slice.content.firstChild;
  if (!node || holdsSection(slice)) return slice;
  if (!(selection instanceof NodeSelection) && !selection.empty) {
    const start = sectionStart(selection.$from);
    if (start !== null && slice.content.eq(selection.content().content)) {
      const blocks = topLevelBlocks(node.type.schema, slice.content);
      return new Slice(
        Fragment.from(doc.nodeAt(start)!.copy(Fragment.from(blocks))),
        0,
        0,
      );
    }
  }
  let at =
    selection instanceof NodeSelection && selection.node === node
      ? selection.from
      : null;
  // A node can be dragged without being selected.
  if (at === null && slice.size === node.nodeSize)
    doc.forEach((block, offset) => {
      if (block.type.name !== SECTION) return;
      block.descendants((child, pos) => {
        if (child === node) at = offset + 1 + pos;
      });
    });
  if (at === null || sectionStart(doc.resolve(at)) === null) return slice;
  return doc.slice(at, at + node.nodeSize, true);
}

/**
 * Inserts closed blocks with sections among them at `pos`. Sections exist
 * only at the top level, so inside a list, a table, code or another section
 * they go after it.
 */
function insertSections(tr: Transaction, pos: number, slice: Slice) {
  const $pos = tr.doc.resolve(pos);
  const blocks = topLevelBlocks(tr.doc.type.schema, slice.content);
  let from = pos;
  let to = pos;
  if ($pos.depth > 0) {
    const block = $pos.node(1);
    from = to = $pos.after(1);
    if ($pos.depth === 1 && block.isTextblock && !block.type.spec.code) {
      if (block.content.size === 0) {
        from = $pos.before(1);
      } else if ($pos.parentOffset === 0) {
        from = to = $pos.before(1);
      } else if ($pos.parentOffset < block.content.size) {
        tr.split(pos);
        from = to = pos + 1;
      }
    }
  }
  tr.replaceWith(from, to, blocks);
  const size = blocks.reduce((sum, block) => sum + block.nodeSize, 0);
  tr.setSelection(Selection.near(tr.doc.resolve(from + size), -1));
}

/**
 * Puts a slice from a section at `pos`. `asText` is the same words as plain
 * text, for a place that is already secret.
 */
function placeSlice(
  tr: Transaction,
  pos: number,
  slice: Slice,
  asText: Slice = slice,
) {
  const inside = sectionStart(tr.doc.resolve(pos)) !== null;
  const fitted = fitSlice(inside ? asText : slice, inside);
  if (holdsSection(fitted)) {
    insertSections(tr, pos, fitted);
    return;
  }
  const steps = tr.steps.length;
  tr.replaceRange(pos, pos, fitted);
  const end = tr.mapping.slice(steps).map(pos);
  tr.setSelection(Selection.near(tr.doc.resolve(end), -1));
}

/** Deletes the selection. The position is where new content goes instead. */
function replaceSelected(state: EditorState): { tr: Transaction; pos: number } {
  const { selection } = state;
  const tr =
    deleteAcrossSections(state) ??
    (selection.empty ? state.tr : state.tr.deleteSelection());
  // Without the block it was in, the caret goes to a neighbour, which can be
  // a section that other people know. New content stays between the two.
  const pos =
    sectionAt(tr.selection.$from) === sectionAt(selection.$from)
      ? tr.selection.from
      : tr.mapping.map(selection.from);
  return { tr, pos };
}

function pasteSlice(state: EditorState, slice: Slice, asText: Slice) {
  const { tr, pos } = replaceSelected(state);
  placeSlice(tr, pos, slice, asText);
  return tr.setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView();
}

/** Drops a slice from a section at `pos`, deleting what was dragged if it moves. */
function dropSlice(
  state: EditorState,
  pos: number,
  slice: Slice,
  asText: Slice,
  moved: boolean,
  draggedNode: NodeSelection | undefined,
): Transaction {
  let tr = state.tr;
  if (moved && draggedNode) draggedNode.replace(tr);
  else if (moved) ({ tr } = replaceSelected(state));
  let at = tr.mapping.map(pos);
  const inside = sectionStart(tr.doc.resolve(at));
  if (inside !== null) {
    // Whole blocks go between the section's blocks, not into one of them.
    const point = dropPoint(tr.doc, at, fitSlice(asText, true));
    if (point !== null && sectionStart(tr.doc.resolve(point)) === inside)
      at = point;
  }
  placeSlice(tr, at, slice, asText);
  return tr.setMeta("uiEvent", "drop").scrollIntoView();
}

/** What was last copied from a section, for a paste that has only its words. */
let copiedSecret: { words: string; slice: unknown } | null = null;

const wordsOf = (text: string) => text.replace(/\s+/g, " ").trim();

function rememberCopied(view: EditorView) {
  const { state } = view;
  if (state.selection.empty) return;
  const { slice, text } = view.serializeForClipboard(state.selection.content());
  copiedSecret = holdsSection(slice)
    ? { words: wordsOf(text), slice: slice.toJSON() }
    : null;
}

/**
 * What a paste or drop holds from a section, or null. ProseMirror reads only
 * the words when they go into code, or are pasted without formatting, which
 * says nothing of the section they came from.
 */
function sliceFromSection(
  schema: Schema,
  data: DataTransfer | null | undefined,
  slice: Slice,
): Slice | null {
  if (holdsSection(slice)) return slice;
  const html = data?.getData("text/html");
  if (!html) {
    const words = wordsOf(data?.getData("text/plain") ?? "");
    return words && words === copiedSecret?.words
      ? Slice.fromJSON(schema, copiedSecret.slice)
      : null;
  }
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // For text from one paragraph, ProseMirror names what was around it here.
  const around = body
    .querySelector("[data-pm-slice]")
    ?.getAttribute("data-pm-slice");
  const marked = body.querySelector("[data-secret-section]") !== null;
  if (!marked && !around?.includes(`"${SECTION}"`)) return null;
  const { content } = DocumentParser.fromSchema(schema).parseSlice(body);
  const parsed = new Slice(content, 0, 0);
  if (holdsSection(parsed)) return parsed;
  const section = schema.nodes[SECTION]!.create(
    null,
    topLevelBlocks(schema, content),
  );
  return new Slice(Fragment.from(section), 0, 0);
}

// ── Ids ──

/** On a transaction that is allowed to change which text is in a section. */
interface SectionsMeta {
  /** Section ids this text has, besides those its document shows. */
  known?: string[];
  /** The document was replaced by a stored text. */
  loaded?: boolean;
}

/** Ids of sections and of missing sections this text has had. */
interface KnownIds {
  sections: ReadonlySet<string>;
  missing: ReadonlySet<string>;
}

const sectionsKey = new PluginKey<KnownIds>("secretSections");

/** Marks a transaction that replaces the document with a stored text. */
export function markLoaded(tr: Transaction): Transaction {
  return tr.setMeta(sectionsKey, { loaded: true } satisfies SectionsMeta);
}

function idsOf(doc: PMNode, type: string): string[] {
  const ids: string[] = [];
  doc.forEach((node) => {
    if (node.type.name === type) ids.push(node.attrs.id as string);
  });
  return ids;
}

/**
 * Gives an id of its own to every section that arrived as a copy: one whose
 * id another section here has, or that came from another text. A section that
 * was moved keeps its id, and with it who knows it. A missing section has
 * nothing to copy, so its copies are dropped.
 */
function separateCopies(
  transactions: readonly Transaction[],
  before: EditorState,
  after: EditorState,
  isSharedChange: (tr: Transaction) => boolean,
): Transaction | null {
  if (!transactions.some((tr) => tr.docChanged)) return null;
  // The author who pasted a section gives it its id, and everyone else gets
  // that one. If each editor made an id, they would overwrite one another's.
  if (transactions.some(isSharedChange)) return null;
  if (
    transactions.some((tr) => (tr.getMeta(sectionsKey) as SectionsMeta)?.loaded)
  )
    return null;
  const known = sectionsKey.getState(after)!;

  // Sections that were here before and still are hold on to their ids.
  const stayed = new Set<number>();
  const taken = new Set<string>();
  before.doc.forEach((node, offset) => {
    if (!isSectionNode(node)) return;
    const at = transactions.reduce((pos, tr) => tr.mapping.map(pos, 1), offset);
    const now = after.doc.nodeAt(at);
    if (now?.type !== node.type || now.attrs.id !== node.attrs.id) return;
    stayed.add(at);
    taken.add(node.attrs.id as string);
  });

  const { tr } = after;
  const created: string[] = [];
  after.doc.forEach((node, offset) => {
    if (!isSectionNode(node) || stayed.has(offset)) return;
    const id = node.attrs.id as string;
    const missing = node.type.name === MISSING_SECTION;
    const ours = (missing ? known.missing : known.sections).has(id);
    if (ours && !taken.has(id)) {
      taken.add(id);
      return;
    }
    const at = tr.mapping.map(offset);
    if (missing) {
      tr.replaceWith(
        at,
        at + node.nodeSize,
        after.schema.nodes.paragraph!.create(),
      );
      return;
    }
    const fresh = newSectionId();
    created.push(fresh);
    tr.setNodeMarkup(at, undefined, { id: fresh, grantCount: null });
  });
  return tr.docChanged
    ? tr.setMeta(sectionsKey, { known: created } satisfies SectionsMeta)
    : null;
}

// ── The extension ──

/** Enter on the last, empty line of a section continues after the section. */
function leaveSection(state: EditorState): Transaction | null {
  const { $from, empty } = state.selection;
  if (!empty || sectionStart($from) === null || $from.depth !== 2) return null;
  const section = $from.node(1);
  if ($from.parent.type.name !== "paragraph" || $from.parent.content.size > 0)
    return null;
  if (section.childCount < 2 || $from.index(1) !== section.childCount - 1)
    return null;
  const tr = state.tr.delete($from.before(2), $from.after(2));
  const after = tr.mapping.map($from.after(1));
  tr.insert(after, state.schema.nodes.paragraph!.create());
  return tr
    .setSelection(TextSelection.create(tr.doc, after + 1))
    .scrollIntoView();
}

export interface SectionEditingOptions {
  /** Whether a transaction brings a change from Yjs into the editor. */
  isSharedChange: (tr: Transaction) => boolean;
}

export const SecretSectionEditing = Extension.create<SectionEditingOptions>({
  name: "secretSectionEditing",
  // Before the editor's own keys and paste handling.
  priority: 1000,

  addOptions() {
    return { isSharedChange: () => false };
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const tr = leaveSection(editor.state);
        if (tr) editor.view.dispatch(tr);
        return tr !== null;
      },
      Backspace: ({ editor }) => {
        const { state } = editor;
        const { $from, empty } = state.selection;
        const start = sectionStart($from);
        if (!empty || start === null || $from.depth !== 2) return false;
        if ($from.index(1) > 0 || $from.parentOffset > 0) return false;
        if ($from.parent.type.name !== "paragraph") return false;
        // An empty section goes; the start of any other one is a stop.
        const alone = $from.node(1).childCount === 1;
        if (alone && $from.parent.content.size === 0) {
          editor.view.dispatch(makeOrdinary(state, start));
        }
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const { isSharedChange } = this.options;
    const deleteFirst = (view: EditorView): boolean => {
      const tr = deleteAcrossSections(view.state);
      if (tr) view.dispatch(tr);
      return tr !== null;
    };
    return [
      new Plugin<KnownIds>({
        key: sectionsKey,
        state: {
          init: (_, { doc }) => ({
            sections: new Set(idsOf(doc, SECTION)),
            missing: new Set(idsOf(doc, MISSING_SECTION)),
          }),
          apply(tr, value) {
            const meta = tr.getMeta(sectionsKey) as SectionsMeta | undefined;
            const shared = tr.docChanged && isSharedChange(tr);
            if (!meta && !shared) return value;
            const loaded = (type: string) =>
              meta?.loaded || shared ? idsOf(tr.doc, type) : [];
            return {
              sections: new Set([
                ...value.sections,
                ...(meta?.known ?? []),
                ...loaded(SECTION),
              ]),
              missing: new Set([...value.missing, ...loaded(MISSING_SECTION)]),
            };
          },
        },
        // Undo and redo return to a document that was allowed, and a change
        // from another author passed this filter in their editor.
        filterTransaction: (tr) =>
          !tr.docChanged ||
          isSharedChange(tr) ||
          tr.getMeta(sectionsKey) !== undefined ||
          isHistoryTransaction(tr) ||
          !movesAcrossEdge(tr),
        appendTransaction: (transactions, before, after) =>
          separateCopies(transactions, before, after, isSharedChange),
        props: {
          handleKeyDown(view, event) {
            if (event.key === "Backspace" || event.key === "Delete") {
              return deleteFirst(view);
            }
            // Enter then splits what the deletion left.
            if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
              deleteFirst(view);
            }
            return false;
          },
          handleTextInput(view, _from, _to, text) {
            const tr = deleteAcrossSections(view.state);
            if (tr) view.dispatch(tr.insertText(text));
            return tr !== null;
          },
          handleDOMEvents: {
            copy(view) {
              rememberCopied(view);
              return false;
            },
            cut(view, event) {
              rememberCopied(view);
              const tr = deleteAcrossSections(view.state);
              if (!tr || !event.clipboardData) return false;
              const { dom, text } = view.serializeForClipboard(
                view.state.selection.content(),
              );
              event.preventDefault();
              event.clipboardData.clearData();
              event.clipboardData.setData("text/html", dom.innerHTML);
              event.clipboardData.setData("text/plain", text);
              view.dispatch(tr.setMeta("uiEvent", "cut"));
              return true;
            },
          },
          transformCopied: (slice, view) => withItsSection(slice, view.state),
          handlePaste(view, event, slice) {
            const { state } = view;
            const { schema, selection } = state;
            const { clipboardData } = event;
            const secret = sliceFromSection(schema, clipboardData, slice);
            if (!secret) {
              deleteFirst(view);
              return false;
            }
            // Table cells replace the cells of a table in the same section.
            const inside = sectionStart(selection.$from) !== null;
            if (
              inside &&
              !crossesEdge(state) &&
              pasteCells(view, event, fitSlice(secret, true))
            )
              return true;
            view.dispatch(pasteSlice(state, secret, slice));
            return true;
          },
          handleDrop(view, event, slice, moved) {
            const { state } = view;
            const at = { left: event.clientX, top: event.clientY };
            const pos = view.posAtCoords(at)?.pos;
            if (pos === undefined) return false;
            const { schema } = state;
            const secret = holdsSection(slice)
              ? slice
              : event.dataTransfer?.getData("text/html")
                ? sliceFromSection(schema, event.dataTransfer, slice)
                : null;
            if (!secret) return false;
            // Set when a node was dragged without being selected. ProseMirror
            // leaves it out of the type.
            const { node } = (view.dragging ?? {}) as { node?: NodeSelection };
            view.focus();
            view.dispatch(dropSlice(state, pos, secret, slice, moved, node));
            return true;
          },
        },
      }),
    ];
  },
});
