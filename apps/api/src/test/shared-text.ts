import { COLLAB_FRAGMENT } from "@loreum/types";
import * as Y from "yjs";

/*
 * What an author's editor does to a shared text, made directly in Yjs: the
 * API's tests have no browser to run the editor in.
 */

const fragmentOf = (document: Y.Doc) =>
  document.getXmlFragment(COLLAB_FRAGMENT);

function wordsOf(node: unknown): string {
  if (node instanceof Y.XmlText) {
    return (node.toDelta() as { insert: unknown }[])
      .map(({ insert }) => (typeof insert === "string" ? insert : ""))
      .join("");
  }
  return node instanceof Y.XmlElement
    ? node.toArray().map(wordsOf).join("|")
    : "";
}

/** The words of each block, with "|" between the blocks inside one. */
export function blocksOf(document: Y.Doc): string[] {
  return fragmentOf(document).toArray().map(wordsOf);
}

function textsIn(node: Y.XmlFragment): Y.XmlText[] {
  return node
    .toArray()
    .flatMap((child) =>
      child instanceof Y.XmlText
        ? [child]
        : child instanceof Y.XmlElement
          ? textsIn(child)
          : [],
    );
}

/** Types `words` right after the first place that says `after`. */
export function typeAfter(document: Y.Doc, after: string, words: string): void {
  const text = textsIn(fragmentOf(document)).find((node) =>
    wordsOf(node).includes(after),
  );
  if (!text) throw new Error(`The text doesn't say "${after}"`);
  text.insert(wordsOf(text).indexOf(after) + after.length, words);
}

/** Deletes `words` from the first paragraph that has them. */
export function deleteWords(document: Y.Doc, words: string): void {
  const text = textsIn(fragmentOf(document)).find((node) =>
    wordsOf(node).includes(words),
  );
  if (!text) throw new Error(`The text doesn't say "${words}"`);
  text.delete(wordsOf(text).indexOf(words), words.length);
}

export function paragraph(words: string): Y.XmlElement {
  const element = new Y.XmlElement("paragraph");
  element.insert(0, [new Y.XmlText(words)]);
  return element;
}

/** A paragraph with a link to `target` after its words. */
export function paragraphWithLink(words: string, target: string): Y.XmlElement {
  const element = paragraph(words);
  const link = new Y.XmlElement("reference");
  link.setAttribute("target", target);
  element.insert(1, [link]);
  return element;
}

/** A secret section that an author makes or pastes. */
export function section(id: string, words: string): Y.XmlElement {
  const element = new Y.XmlElement("restrictedSection");
  element.setAttribute("id", id);
  element.insert(0, [paragraph(words)]);
  return element;
}

/** Adds a block at the end. */
export function addBlock(document: Y.Doc, block: Y.XmlElement): void {
  const fragment = fragmentOf(document);
  fragment.insert(fragment.length, [block]);
}

export function deleteBlock(document: Y.Doc, index: number): void {
  fragmentOf(document).delete(index, 1);
}

/** Deletes one item of the list that is the block at `index`. */
export function deleteItem(document: Y.Doc, index: number, item: number): void {
  (fragmentOf(document).get(index) as Y.XmlElement).delete(item, 1);
}

/** A table whose cells all say "x". */
export function table(rows: number, columns: number): Y.XmlElement {
  const elementOf = (name: string, children: Y.XmlElement[]) => {
    const element = new Y.XmlElement(name);
    element.insert(0, children);
    return element;
  };
  return elementOf(
    "table",
    Array.from({ length: rows }, (_, row) =>
      elementOf(
        "tableRow",
        Array.from({ length: columns }, () =>
          elementOf(row === 0 ? "tableHeader" : "tableCell", [paragraph("x")]),
        ),
      ),
    ),
  );
}

/** Ctrl+Z for what is done in this copy from now on. */
export function undoOf(document: Y.Doc): Y.UndoManager {
  return new Y.UndoManager(fragmentOf(document), { captureTimeout: 0 });
}
