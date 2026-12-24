import { Fragment, type NodeType, type Schema } from "@tiptap/pm/model";
import { updateYFragment } from "@tiptap/y-tiptap";
import {
  Doc,
  XmlElement,
  XmlText,
  applyUpdate,
  encodeSnapshot,
  encodeStateAsUpdate,
  encodeStateVector,
  findRootTypeKey,
  snapshot,
  type XmlFragment,
} from "yjs";
import { RichTextError } from "./errors.js";
import { SECTION } from "./secret-sections.js";
import {
  assertConvertible,
  markTypeOf,
  runsOf,
  unknownContent,
} from "./shared-content.js";

/*
 * Repairing what a merge can break. Each author's change fits the schema, but
 * two at once may not: when each of two authors deletes one of the last two
 * items of a list, no item is left.
 *
 * A repair only adds what is missing. It never deletes an element that could
 * hold words, because another author may be typing in it, and never copies
 * text, because two repairs would then both add it.
 */

export interface SeparatedSection {
  /** The new id of the section. */
  id: string;
  /** The id it had, which another section in the document keeps. */
  copyOf: string;
}

export interface SharedRepair {
  changed: boolean;
  /** Sections that got an id of their own, because another had the same. */
  separated: SeparatedSection[];
}

/** Changes whenever a repair would do something else for the same document. */
const REPAIR_VERSION = 1;

/**
 * Makes the document `fragment` is in fit `schema` again, keeping all of its
 * text, and gives each secret section an id of its own. Repairing a valid
 * document changes nothing.
 *
 * Every process that repairs the same state makes the same update, so the
 * repairs of two servers merge as one. `origin` is the origin of the Yjs
 * transaction. Throws RichTextError when the document can't be repaired, and
 * then leaves it as it is.
 */
export function repairSharedDocument(
  fragment: XmlFragment,
  schema: Schema,
  origin?: unknown,
): SharedRepair {
  const { doc } = fragment;
  if (!doc) throw new Error("The fragment must belong to a Yjs document");
  assertConvertible(fragment);
  if (!repair(fragment, schema, false).changed)
    return { changed: false, separated: [] };

  // The repair is made in a copy, as a client that only this state leads to.
  const copy = new Doc();
  applyUpdate(copy, encodeStateAsUpdate(doc));
  const state = encodeSnapshot(snapshot(doc));
  let client = digest(state, REPAIR_VERSION) >>> 0;
  while (copy.store.clients.has(client)) client = (client + 1) >>> 0;
  copy.clientID = client;
  const copied = copy.getXmlFragment(findRootTypeKey(fragment));
  const result = copy.transact(() => repair(copied, schema, true));
  applyUpdate(doc, encodeStateAsUpdate(copy, encodeStateVector(doc)), origin);
  return result;
}

/** Repairs `fragment`, or with `write` false only tells whether it needs it. */
function repair(
  fragment: XmlFragment,
  schema: Schema,
  write: boolean,
): SharedRepair {
  const result: SharedRepair = { changed: false, separated: [] };
  repairBlocks(fragment, schema.topNodeType, write, result);
  separateSections(fragment, write, result);
  return result;
}

/** The first section with an id keeps it, and who may read it. */
function separateSections(
  fragment: XmlFragment,
  write: boolean,
  result: SharedRepair,
) {
  const taken = new Set<unknown>();
  for (const child of fragment.toArray()) {
    if (!(child instanceof XmlElement) || child.nodeName !== SECTION) continue;
    const copyOf = child.getAttribute("id") ?? "";
    if (!taken.has(copyOf)) {
      taken.add(copyOf);
      continue;
    }
    const { client, clock } = child._item!.id;
    const id = sectionIdFrom(`${copyOf} ${client} ${clock}`);
    result.changed = true;
    result.separated.push({ id, copyOf });
    if (!write) continue;
    child.setAttribute("id", id);
    child.removeAttribute("grantCount");
  }
}

function repairBlocks(
  parent: XmlFragment,
  type: NodeType,
  write: boolean,
  result: SharedRepair,
) {
  const { schema } = type;
  const add = (previous: XmlElement | null, missing: Fragment) => {
    result.changed = true;
    if (!write) return;
    missing.forEach((node) => {
      const element = new XmlElement(node.type.name);
      parent.insertAfter(previous, [element]);
      updateYFragment(parent.doc!, element, node, {
        mapping: new Map(),
        isOMark: new Map(),
      });
      previous = element;
    });
  };

  let match = type.contentMatch;
  let previous: XmlElement | null = null;
  for (const child of parent.toArray()) {
    if (child instanceof XmlText && child.length === 0) continue;
    if (!(child instanceof XmlElement)) throw beyondRepair(type);
    const childType = schema.nodes[child.nodeName];
    if (!childType) throw unknownContent(child.nodeName);
    if (childType.isTextblock) repairLine(child, childType, write, result);
    else if (!childType.isLeaf) repairBlocks(child, childType, write, result);

    let next = match.matchType(childType);
    if (!next) {
      const missing = match.fillBefore(Fragment.from(childType.create()));
      const filled = missing && match.matchFragment(missing);
      next = filled?.matchType(childType) ?? null;
      if (!missing || !next) {
        // Two repairs of an empty table cell may each add a paragraph.
        const empty = child.nodeName === "paragraph" && child.length === 0;
        if (!empty) throw beyondRepair(type);
        result.changed = true;
        if (write) parent.delete(parent.toArray().indexOf(child), 1);
        continue;
      }
      add(previous, missing);
    }
    match = next;
    previous = child;
  }
  if (type.name === "table" && !hasCells(parent)) {
    const cell = schema.nodes.tableHeader!.createAndFill()!;
    add(previous, Fragment.from(schema.nodes.tableRow!.create(null, cell)));
  } else if (!match.validEnd) {
    add(previous, match.fillBefore(Fragment.empty, true)!);
  }
}

function hasCells(table: XmlFragment): boolean {
  return table
    .toArray()
    .some((row) => row instanceof XmlElement && row.length > 0);
}

/** Takes marks off text that can't have them, such as bold in a code block. */
function repairLine(
  line: XmlElement,
  type: NodeType,
  write: boolean,
  result: SharedRepair,
) {
  for (const child of line.toArray()) {
    if (child instanceof XmlElement) {
      const childType = type.schema.nodes[child.nodeName];
      if (!childType) throw unknownContent(child.nodeName);
      if (!type.contentMatch.matchType(childType)) throw beyondRepair(type);
      continue;
    }
    if (!(child instanceof XmlText)) throw unknownContent("a hook");
    let at = 0;
    for (const { insert, attributes = {} } of runsOf(child)) {
      const refused = Object.keys(attributes).filter(
        (name) => !type.allowsMarkType(markTypeOf(type.schema, name)),
      );
      if (refused.length) {
        result.changed = true;
        if (write)
          child.format(
            at,
            insert.length,
            Object.fromEntries(refused.map((name) => [name, null])),
          );
      }
      at += insert.length;
    }
  }
}

function beyondRepair(type: NodeType): RichTextError {
  return new RichTextError(
    "damaged",
    `The content of a ${type.name} can't be repaired`,
  );
}

/** A number that is the same for the same bytes; not a safe hash. */
function digest(bytes: Uint8Array, seed: number): number {
  let [a, b] = [0xdeadbeef ^ seed, 0x41c6ce57 ^ seed];
  for (const byte of bytes) {
    a = Math.imul(a ^ byte, 2654435761);
    b = Math.imul(b ^ byte, 1597334677);
  }
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

/** An id in the form of newSectionId, always the same for the same text. */
function sectionIdFrom(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return [1, 2, 3, 4]
    .map((seed) => digest(bytes, seed).toString(36).padStart(11, "0").slice(-6))
    .join("");
}
