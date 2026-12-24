import type { AnyExtension } from "@tiptap/core";
import { Node as PMNode, type Schema } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import {
  prosemirrorToYXmlFragment,
  yXmlFragmentToProsemirrorJSON,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import type { XmlFragment } from "yjs";
import { restoreMarks } from "./inline-marks.js";
import { documentExtensions, type DocumentOptions } from "./schema.js";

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
 * adds TipTap's Collaboration extension.
 */
export function sharedDocumentExtensions({
  sections,
}: Pick<DocumentOptions, "sections"> = {}): AnyExtension[] {
  return documentExtensions({ sections, isSharedChange });
}

/**
 * Makes `fragment` hold `doc`, a document of the shared schema. Blocks that
 * are already the same are left alone, so that changes other authors make to
 * them at the same time are kept.
 */
export function writeSharedDocument(fragment: XmlFragment, doc: PMNode): void {
  prosemirrorToYXmlFragment(doc, fragment);
}

/**
 * The document `fragment` holds; `schema` is a shared one. Throws when the
 * content does not fit the schema, and never changes the fragment. (The
 * binding's own yXmlFragmentToProseMirrorRootNode deletes what doesn't fit.)
 */
export function readSharedDocument(
  fragment: XmlFragment,
  schema: Schema,
): PMNode {
  if (fragment.length === 0) return schema.topNodeType.createAndFill()!;
  const doc = PMNode.fromJSON(schema, yXmlFragmentToProsemirrorJSON(fragment));
  doc.check();
  return restoreMarks(doc);
}
