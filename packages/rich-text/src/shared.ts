import type { AnyExtension } from "@tiptap/core";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { Doc, applyUpdate, type XmlFragment } from "yjs";
import { isSection } from "./block-matching.js";
import { SECTION } from "./secret-sections.js";
import { isSectionId } from "./section-markers.js";
import { RichTextError } from "./errors.js";
import { documentExtensions, type DocumentOptions } from "./schema.js";
import {
  assertConvertible,
  assertShareable,
  readChildren,
} from "./shared-content.js";
import { SharedEditing } from "./shared-editing.js";
import { changeInCopy, digest } from "./shared-copy.js";
import { unsavedIn, type Unsaved } from "./shared-unsaved.js";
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
 * only ever used for the section with its id. Empty paragraphs and the line
 * breaks that Markdown can't hold stay. Of equal blocks in a row the first ones stay.
 *
 * What the fragment has and `doc` doesn't is deleted, so use this only for a
 * document that nobody has open, such as a new one, and outsideWriteUpdate
 * for any other. Throws RichTextError, and writes nothing, when `doc` is too
 * large to share.
 */
export function writeSharedDocument(fragment: XmlFragment, doc: PMNode): void {
  assertShareable(doc);
  writeShared(fragment, doc, { fromMarkdown: true });
}

/**
 * The update that makes a stored document hold `doc`, for a text that
 * something other than its open document changed. `state` is the stored state
 * and must hold the text that `doc` was changed from; merge the update into
 * the state and into the document that authors have open.
 *
 * `live` is the state of the document that authors have open, if there is one.
 * A new reference, image or line break in the middle of a line moves one side
 * of the line, and with `live` that is the side where nobody typed since
 * `state` was stored. Without it, words typed there can change places.
 *
 * The same arguments always give the same update, so merging it twice adds
 * nothing. Two different texts written from one state give two changes
 * that both apply, so store the merged state before anyone else can write
 * from the old one. Throws RichTextError when `doc` is too large to share.
 */
export function outsideWriteUpdate(
  state: Uint8Array,
  field: string,
  doc: PMNode,
  live?: Uint8Array,
): Uint8Array {
  assertShareable(doc);
  const stored = new Doc();
  applyUpdate(stored, state);
  let unsaved: Unsaved | null = null;
  if (live) {
    const open = new Doc();
    applyUpdate(open, state);
    applyUpdate(open, live);
    unsaved = unsavedIn(open, stored);
  }
  const typed = live ? [digest(live, 1), digest(live, 2)] : [];
  const key = `write ${JSON.stringify([field, doc.toJSON(), ...typed])}`;
  return changeInCopy(stored, key, (copy) =>
    writeShared(copy.getXmlFragment(field), doc, {
      fromMarkdown: true,
      unsaved,
    }),
  ).update;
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
  doc.forEach((node) => {
    const { type, attrs } = node;
    if (isSection(node) && !isSectionId(attrs.id))
      throw new RichTextError("damaged", "A secret section has no valid id");
    if (type.name !== SECTION) return;
    if (ids.has(attrs.id))
      throw new RichTextError("damaged", "Two secret sections have one id");
    ids.add(attrs.id);
  });
  return doc;
}
