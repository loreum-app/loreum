import { getSchema } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import {
  serializeMarkdown,
  serializeSections,
  parseMarkdown,
} from "@loreum/rich-text";
import {
  readSharedDocument,
  sharedDocumentExtensions,
} from "@loreum/rich-text/shared";
import { COLLAB_FRAGMENT, type CollabModel } from "@loreum/types";
import { XmlElement, XmlText, applyUpdate, Doc, type XmlFragment } from "yjs";
import { readableText } from "@/lib/text-sections";

/* Reads the words of a shared document, for its author to copy. */

/** Whether the texts of these records can hold secret sections. */
export function holdsSections(model: CollabModel): boolean {
  return model === "Entity" || model === "LoreArticle";
}

/** Which of these secret sections the document has now. */
export function sectionsIn(document: Doc, ids: readonly string[]): string[] {
  const blocks = document.getXmlFragment(COLLAB_FRAGMENT).toArray();
  const present = new Set(
    blocks.map(
      (block) => block instanceof XmlElement && block.getAttribute("id"),
    ),
  );
  return ids.filter((id) => present.has(id));
}

const schemas = new Map<boolean, Schema>();

export function sharedSchema(sections: boolean): Schema {
  let schema = schemas.get(sections);
  if (!schema) {
    schema = getSchema(sharedDocumentExtensions({ sections }));
    schemas.set(sections, schema);
  }
  return schema;
}

/**
 * The document as Markdown, with the text of each secret section between two
 * lines that say so. A document that can't be read as Markdown gives its bare
 * words.
 */
export function wordsOf(document: Doc, model: CollabModel): string {
  const fragment = document.getXmlFragment(COLLAB_FRAGMENT);
  const schema = sharedSchema(holdsSections(model));
  try {
    const doc = readSharedDocument(fragment, schema);
    const text = serializeMarkdown(doc);
    const empty = parseMarkdown(schema, "", []);
    return readableText(text, serializeSections(doc, text, empty));
  } catch {
    return bareWords(fragment).trim();
  }
}

/** The words of a stored copy. */
export function wordsInState(state: Uint8Array, model: CollabModel): string {
  const document = new Doc();
  applyUpdate(document, state);
  return wordsOf(document, model);
}

function bareWords(node: XmlFragment | XmlElement): string {
  return node
    .toArray()
    .map((child) => {
      if (child instanceof XmlText)
        return (child.toDelta() as { insert: unknown }[])
          .map(({ insert }) => (typeof insert === "string" ? insert : ""))
          .join("");
      return child instanceof XmlElement ? `${bareWords(child)}\n` : "";
    })
    .join("");
}
