import type { AnyExtension } from "@tiptap/core";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import type { XmlFragment } from "yjs";
import { SECTION } from "./secret-sections.js";
import { RichTextError } from "./errors.js";
import { documentExtensions, type DocumentOptions } from "./schema.js";
import {
  assertConvertible,
  assertShareable,
  readChildren,
} from "./shared-content.js";
import { SharedEditing } from "./shared-editing.js";
import { writeShared } from "./shared-write.js";

export { SHARED_DOCUMENT_LIMITS } from "./shared-content.js";
export {
  repairSharedDocument,
  type SeparatedSection,
  type SharedRepair,
} from "./shared-repair.js";

/*
 * Documents that several authors edit at once through Yjs. This is an entry
 * point of its own so that an editor for one author doesn't load Yjs.
 */

/** Whether a transaction brings a change from Yjs into the editor. */
function isSharedChange(tr: Transaction): boolean {
  return tr.getMeta(ySyncPluginKey) !== undefined;
}

/**
 * documentExtensions for a shared document. Use their schema on the server
 * as well: it has attributes that Yjs needs to keep every mark. The caller
 * adds TipTap's Collaboration extension, with ySyncOptions.onInvalidContent.
 */
export function sharedDocumentExtensions({
  sections,
}: Pick<DocumentOptions, "sections"> = {}): AnyExtension[] {
  return [...documentExtensions({ sections, isSharedChange }), SharedEditing];
}

/**
 * Makes `fragment` hold `doc`, a document of the shared schema read from
 * Markdown. Only what differs is written, down to the words, so what other
 * authors change at the same time is kept, and a secret section's element is
 * only ever used for the section with its id. Empty paragraphs, which
 * Markdown can't hold, stay.
 *
 * What the fragment has and `doc` doesn't is deleted. So write into a copy
 * that holds the text `doc` was changed from, and merge the update into the
 * document that authors have open. Throws RichTextError, and writes nothing,
 * when `doc` is too large to share.
 */
export function writeSharedDocument(fragment: XmlFragment, doc: PMNode): void {
  assertShareable(doc);
  writeShared(fragment, doc, { keepEmptyParagraphs: true });
}

/**
 * The document `fragment` holds; `schema` is a shared one. Never changes the
 * fragment. (The binding's own yXmlFragmentToProseMirrorRootNode deletes what
 * doesn't fit.) Throws RichTextError when the document is too large, has
 * content the schema doesn't know, or needs repairSharedDocument.
 */
export function readSharedDocument(
  fragment: XmlFragment,
  schema: Schema,
): PMNode {
  if (fragment.length === 0) return schema.topNodeType.createAndFill()!;
  assertConvertible(fragment);
  const doc = schema.topNodeType.create(null, readChildren(fragment, schema));
  try {
    doc.check();
  } catch (error) {
    throw new RichTextError("damaged", "The document doesn't fit the schema", {
      cause: error,
    });
  }
  const ids = new Set<unknown>();
  doc.forEach(({ type, attrs }) => {
    if (type.name !== SECTION) return;
    if (ids.has(attrs.id))
      throw new RichTextError("damaged", "Two secret sections have one id");
    ids.add(attrs.id);
  });
  return doc;
}
