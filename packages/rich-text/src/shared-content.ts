import type { Mark, Node as PMNode, Schema } from "@tiptap/pm/model";
import type { ProsemirrorMapping } from "@tiptap/y-tiptap";
import { XmlElement, XmlText, type XmlFragment } from "yjs";
import { RichTextError } from "./errors.js";
import { withOwnMarks } from "./inline-marks.js";
import { MARKDOWN_LIMITS } from "./markdown.js";

/*
 * Reading the elements of a shared document as ProseMirror nodes. Reading
 * never changes the document, and doesn't check that content fits.
 */

/**
 * The most a shared document may hold, its secret sections included. Yjs
 * takes time that grows with the square of the elements a change replaces, in
 * the API and for everyone who receives it: about half a second at this limit
 * and four seconds at four times as many.
 */
export const SHARED_DOCUMENT_LIMITS = {
  /** Elements and texts: two for a paragraph, three for a table cell. */
  nodes: 12_000,
  characters: 2_000_000,
  /** Elements inside one another; a nested list item takes two. */
  depth: 2 * MARKDOWN_LIMITS.nesting + 10,
} as const;

interface Size {
  nodes: number;
  characters: number;
}

function grow(size: Size, attributes: object, depth: number, text = 0) {
  size.nodes++;
  size.characters += text;
  for (const value of Object.values(attributes) as unknown[])
    if (typeof value === "string") size.characters += value.length;
  const { nodes, characters } = SHARED_DOCUMENT_LIMITS;
  if (depth > SHARED_DOCUMENT_LIMITS.depth)
    throw new RichTextError("too-complex", "The document is nested too deeply");
  if (size.nodes > nodes)
    throw new RichTextError(
      "too-complex",
      "The text has too many paragraphs, list items, or table cells to be edited together. Make it shorter to save it.",
    );
  if (size.characters > characters)
    throw new RichTextError("too-complex", "The document is too large");
}

/** Throws when a shared document is beyond the limits, without reading it. */
export function assertConvertible(fragment: XmlFragment): void {
  const size: Size = { nodes: 0, characters: 0 };
  const visit = (parent: XmlFragment, depth: number) => {
    for (const child of parent.toArray()) {
      if (child instanceof XmlText) grow(size, {}, depth, child.length);
      else if (child instanceof XmlElement) {
        grow(size, child.getAttributes(), depth);
        visit(child, depth + 1);
      }
    }
  };
  visit(fragment, 1);
}

/** Throws when `doc` would make a shared document beyond the limits. */
export function assertShareable(doc: PMNode): void {
  const size: Size = { nodes: 0, characters: 0 };
  const visit = (parent: PMNode, depth: number) =>
    parent.forEach((child) => {
      grow(size, child.attrs, depth, child.text?.length);
      visit(child, depth + 1);
    });
  visit(doc, 1);
}

/** One stretch of text with the same marks. */
export interface TextRun {
  insert: string;
  attributes?: Record<string, Record<string, unknown>>;
}

export function runsOf(text: XmlText): TextRun[] {
  return text.toDelta() as TextRun[];
}

/** The binding adds a hash to the name of a mark that can be set twice. */
const markName = (attribute: string) =>
  attribute.replace(/--[a-zA-Z0-9+/=]{8}$/, "");

export function markTypeOf(schema: Schema, attribute: string) {
  const type = schema.marks[markName(attribute)];
  if (!type) throw unknownContent(attribute);
  return type;
}

export function unknownContent(name: string): RichTextError {
  return new RichTextError(
    "unknown-content",
    `The document has content of a kind this release doesn't know: ${name}`,
  );
}

function textNodes(text: XmlText, schema: Schema): PMNode[] {
  return runsOf(text).map(({ insert, attributes = {} }) => {
    if (typeof insert !== "string") throw unknownContent("an embed in a text");
    const marks: Mark[] = Object.entries(attributes).map(([name, attrs]) =>
      markTypeOf(schema, name).create(attrs),
    );
    return schema.text(insert, marks);
  });
}

/** The nodes a parent's children stand for; neighbouring texts are joined. */
export function readChildren(
  parent: XmlFragment,
  schema: Schema,
  mapping?: ProsemirrorMapping,
): PMNode[] {
  // Not flatMap with spreading: a text can have very many runs.
  const nodes: PMNode[] = [];
  for (const child of parent.toArray()) {
    if (child instanceof XmlText)
      for (const node of textNodes(child, schema)) nodes.push(node);
    else if (child instanceof XmlElement)
      nodes.push(readElement(child, schema, mapping));
    else throw unknownContent("a hook");
  }
  return nodes;
}

/** The node an element stands for; `mapping` remembers it. */
export function readElement(
  element: XmlElement,
  schema: Schema,
  mapping?: ProsemirrorMapping,
): PMNode {
  const known = mapping?.get(element);
  if (known && !Array.isArray(known)) return known;
  const type = schema.nodes[element.nodeName];
  if (!type) throw unknownContent(element.nodeName);
  const node = withOwnMarks(
    type.create(
      element.getAttributes(),
      readChildren(element, schema, mapping),
    ),
  );
  mapping?.set(element, node);
  return node;
}
