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
import {
  ContentString,
  Item,
  XmlElement,
  XmlText,
  applyUpdate,
  Doc,
  iterateDeletedStructs,
  type Transaction,
  type XmlFragment,
} from "yjs";
import { readableText } from "@/lib/text-sections";
import type { KeptCopy } from "./kept-copies";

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
    // Markdown writes a space at the end as a code.
    return readableText(text, serializeSections(doc, text, empty)).replace(
      /(?:&#x20;)+$/,
      "",
    );
  } catch {
    return bareWords(fragment).trim();
  }
}

function wordsInState(state: Uint8Array, model: CollabModel): string {
  const document = new Doc();
  applyUpdate(document, state);
  return wordsOf(document, model);
}

/** The words of a copy, as its author had them. */
export function wordsOfCopy({ words, state, place }: KeptCopy): string {
  return words ?? wordsInState(state, place.model);
}

/**
 * The words that this page typed since its Yjs clock was `since`, that the
 * transaction deleted, and that aren't elsewhere in the document either.
 * Read it in "afterTransaction": Yjs drops deleted content after that.
 */
export function removedWords(transaction: Transaction, since: number): string {
  const { doc, deleteSet } = transaction;
  const parts: string[] = [];
  let parent: unknown = null;
  iterateDeletedStructs(transaction, deleteSet, (struct) => {
    if (!(struct instanceof Item) || struct.id.client !== doc.clientID) return;
    if (!(struct.content instanceof ContentString)) return;
    const words = struct.content.str.slice(
      Math.max(0, since - struct.id.clock),
    );
    if (words && parent && struct.parent !== parent) parts.push("\n");
    if (words) parent = struct.parent;
    parts.push(words);
  });
  const words = parts.join("").trim();
  // A repair or a moved paragraph writes them again in another place.
  const left = bareWords(doc.getXmlFragment(COLLAB_FRAGMENT));
  return left.includes(words) ? "" : words;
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
