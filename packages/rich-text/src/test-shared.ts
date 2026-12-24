import { afterEach, beforeAll, vi } from "vitest";
import { Editor, getSchema } from "@tiptap/core";
import { Collaboration } from "@tiptap/extension-collaboration";
import * as Y from "yjs";
import {
  parseMarkdown,
  serializeMarkdown,
  serializeSections,
  type MarkdownSnapshot,
} from "./markdown.js";
import type { DraftSection } from "./section-markers.js";
import {
  readSharedDocument,
  sharedDocumentExtensions,
  writeSharedDocument,
} from "./shared.js";

/* Servers and authors' editors with copies of one shared document. */

export const FIELD = "text";
export const schema = getSchema(sharedDocumentExtensions({ sections: true }));

const editors: Editor[] = [];

beforeAll(() => {
  // jsdom has no ClipboardEvent, which pasteHTML makes.
  vi.stubGlobal("ClipboardEvent", class extends Event {});
});

afterEach(() => {
  closeEditors();
});

export function closeEditors() {
  editors.splice(0).forEach((editor) => editor.destroy());
  clients = null;
}

let clients: ((below: number) => number) | null = null;

/** Makes the ids of the documents that follow the same on every run. */
export function repeatClients(seed: number) {
  clients = randomNumbers(seed);
}

/** Yjs orders what two clients insert in one place by their ids. */
function newDocument(): Y.Doc {
  const shared = new Y.Doc();
  if (clients) shared.clientID = clients(2 ** 32);
  return shared;
}

/** The stored state of a text, as a server makes it. */
export function store(text: string, sections: DraftSection[] = []) {
  const snapshot = parseMarkdown(schema, text, sections);
  const shared = newDocument();
  writeSharedDocument(shared.getXmlFragment(FIELD), snapshot.doc);
  return { snapshot, state: Y.encodeStateAsUpdate(shared) };
}

export function load(state: Uint8Array): Y.Doc {
  const shared = newDocument();
  Y.applyUpdate(shared, state);
  return shared;
}

export function read(shared: Y.Doc) {
  return readSharedDocument(shared.getXmlFragment(FIELD), schema);
}

export function save(shared: Y.Doc, snapshot: MarkdownSnapshot) {
  const doc = read(shared);
  const text = serializeMarkdown(doc, snapshot);
  return { text, sections: serializeSections(doc, text, snapshot) };
}

/** An author's editor on the stored state, and their copy of the document. */
export function join(state: Uint8Array) {
  const shared = load(state);
  return { editor: openEditor(shared), shared };
}

/** An editor on a document that is already in use. */
export function openEditor(shared: Y.Doc): Editor {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      ...sharedDocumentExtensions({ sections: true }),
      Collaboration.configure({
        document: shared,
        field: FIELD,
        ySyncOptions: { onInvalidContent: () => {} },
      }),
    ],
  });
  editors.push(editor);
  return editor;
}

/** Sends each document what it lacks of the others. */
export function sync(...documents: Y.Doc[]) {
  for (const from of documents)
    for (const to of documents)
      if (from !== to)
        Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
}

/** The start of a node of a type: the first one, or the one at `index`. */
export function find(editor: Editor, type: string, index = 0): number {
  const found: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === type) found.push(pos);
  });
  const start = found[index];
  if (start === undefined)
    throw new Error(`There is no ${type} ${index} in the document`);
  return start;
}

/** The same numbers on every run, so that a failure can be repeated. */
export function randomNumbers(seed: number) {
  let state = Math.imul(seed, 2654435761);
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}
