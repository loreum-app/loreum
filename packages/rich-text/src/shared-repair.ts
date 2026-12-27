import { Fragment, type NodeType, type Schema } from "@tiptap/pm/model";
import { updateYFragment } from "@tiptap/y-tiptap";
import {
  XmlElement,
  XmlText,
  applyUpdate,
  findRootTypeKey,
  type XmlFragment,
} from "yjs";
import { RichTextError } from "./errors.js";
import { isSectionId } from "./section-markers.js";
import { MISSING_SECTION, SECTION } from "./secret-sections.js";
import {
  assertConvertible,
  markTypeOf,
  runsOf,
  unknownContent,
} from "./shared-content.js";
import { changeInCopy, digest } from "./shared-copy.js";

/*
 * Repairing what a merge can break. Each author's change fits the schema, but
 * two at once may not: when each of two authors deletes one of the last two
 * items of a list, no item is left.
 *
 * A repair only adds what is missing. It never deletes an element that could
 * hold words, because another author may be typing in it, and never copies
 * text, because two repairs of different states would both add it. The one
 * exception is a table cell with two paragraphs. An empty one is deleted, and
 * when both have words, there is no other way to keep them.
 */

export interface SeparatedSection {
  /** The new id of the section. */
  id: string;
  /**
   * The id it had, which another section in the document keeps, or null when
   * it had no valid id.
   */
  copyOf: string | null;
}

interface Changes {
  changed: boolean;
  /**
   * Sections that got a new id, because another had the same or theirs was
   * lost. Nobody was given access to them.
   */
  separated: SeparatedSection[];
}

export interface SharedRepair extends Changes {
  /**
   * The Yjs update that makes the same repair in another copy of the document,
   * or null when nothing changed. A copy that has more than the repaired one
   * may need a repair of its own afterwards.
   */
  update: Uint8Array | null;
}

/**
 * Makes the document `fragment` is in fit `schema` again, keeping all of its
 * text, and gives each secret section a valid id of its own. Repairing a valid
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
    return { changed: false, separated: [], update: null };

  const name = findRootTypeKey(fragment);
  const { result, update } = changeInCopy(doc, "repair", (copy) =>
    repair(copy.getXmlFragment(name), schema, true),
  );
  applyUpdate(doc, update, origin);
  return { ...result, update };
}

/** Repairs `fragment`, or with `write` false only tells whether it needs it. */
function repair(
  fragment: XmlFragment,
  schema: Schema,
  write: boolean,
): Changes {
  const result: Changes = { changed: false, separated: [] };
  dropLostMarkers(fragment, write, result);
  repairBlocks(fragment, schema.topNodeType, write, result);
  separateSections(fragment, write, result);
  return result;
}

/** Without its id, a missing section says nothing, and it holds no words. */
function dropLostMarkers(
  fragment: XmlFragment,
  write: boolean,
  result: Changes,
) {
  const lost = fragment
    .toArray()
    .filter(
      (child) =>
        child instanceof XmlElement &&
        child.nodeName === MISSING_SECTION &&
        !isSectionId(child.getAttribute("id")),
    );
  if (lost.length) result.changed = true;
  if (!write) return;
  for (const child of lost)
    fragment.delete(fragment.toArray().indexOf(child), 1);
}

/** The first section with an id keeps it, and who may read it. */
function separateSections(
  fragment: XmlFragment,
  write: boolean,
  result: Changes,
) {
  const sections = fragment
    .toArray()
    .filter(
      (child): child is XmlElement =>
        child instanceof XmlElement && child.nodeName === SECTION,
    );
  const idOf = (section: XmlElement) => {
    const id: unknown = section.getAttribute("id");
    return isSectionId(id) ? id : null;
  };
  const used = new Set(sections.map(idOf));
  const taken = new Set<string>();
  for (const section of sections) {
    const copyOf = idOf(section);
    if (copyOf !== null && !taken.has(copyOf)) {
      taken.add(copyOf);
      continue;
    }
    // From the element alone, so that it gets this id again after an undo.
    const { client, clock } = section._item!.id;
    let id = sectionIdFrom(`${client} ${clock}`);
    for (let i = 1; used.has(id); i++)
      id = sectionIdFrom(`${client} ${clock} ${i}`);
    used.add(id);
    taken.add(id);
    result.changed = true;
    result.separated.push({ id, copyOf });
    if (!write) continue;
    section.setAttribute("id", id);
    section.removeAttribute("grantCount");
  }
}

const isEmptyLine = (line: XmlElement) =>
  line
    .toArray()
    .every((child) => child instanceof XmlText && child.length === 0);

/** Moves what a line holds to the end of the line before it. */
function appendLine(line: XmlElement, moved: XmlElement) {
  const content = moved
    .toArray()
    .map((child) => child.clone() as XmlElement | XmlText);
  line.insert(line.length, [new XmlText(" "), ...content]);
}

function repairBlocks(
  parent: XmlFragment,
  type: NodeType,
  write: boolean,
  result: Changes,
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
        // Two repairs of an empty table cell may each add a paragraph, and
        // an author can then type in each.
        if (
          child.nodeName !== "paragraph" ||
          previous?.nodeName !== "paragraph"
        )
          throw beyondRepair(type);
        result.changed = true;
        if (!write) continue;
        const keepsSecond = isEmptyLine(previous) && !isEmptyLine(child);
        const gone: XmlElement = keepsSecond ? previous : child;
        if (!isEmptyLine(gone)) appendLine(previous, child);
        parent.delete(parent.toArray().indexOf(gone), 1);
        if (keepsSecond) previous = child;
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
  result: Changes,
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

/** An id in the form of newSectionId, always the same for the same text. */
function sectionIdFrom(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return [1, 2, 3, 4]
    .map((seed) => digest(bytes, seed).toString(36).padStart(11, "0").slice(-6))
    .join("");
}
