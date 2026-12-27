import { parentPort, workerData } from "node:worker_threads";
import { getSchema } from "@tiptap/core";
import {
  assertParseable,
  parseMarkdown,
  RichTextError,
  SECTION,
  serializeMarkdown,
  serializeSections,
  type DraftSection,
  type MarkdownSnapshot,
  type RichTextErrorReason,
} from "@loreum/rich-text";
import {
  outsideWriteUpdate,
  readSharedDocument,
  repairSharedDocument,
  sharedDocumentExtensions,
} from "@loreum/rich-text/shared";
import { COLLAB_FRAGMENT } from "@loreum/types";
import * as Y from "yjs";

/*
 * The slow conversions of shared texts. MarkdownThread calls `convert`
 * directly for a short text, and starts this file as a worker thread for a
 * long one. Node runs this file as it is in tests, so it imports only packages
 * and has no syntax that needs a compiler.
 */

/** The schemas of shared documents, on the server as in the editor. */
const SCHEMAS = {
  withSections: getSchema(sharedDocumentExtensions({ sections: true })),
  plain: getSchema(sharedDocumentExtensions()),
};

/** The schema for a text; `sections` when it can hold secret sections. */
export function sharedSchema(sections: boolean) {
  return sections ? SCHEMAS.withSections : SCHEMAS.plain;
}

/** A text with its secret sections; null for a text that can't hold any. */
export interface SharedText {
  text: string;
  sections: { id: string; body: string }[] | null;
}

/**
 * Applies a text that something other than the open document wrote to the
 * stored `state`, the text it was changed from. Without a state, only parses
 * the text, whose result is kept for the task that follows.
 */
export interface WriteTask {
  kind: "write";
  written: SharedText;
  /** How the document reads tables; left out for a new document. */
  tables?: boolean;
  state?: Uint8Array;
  /** The document as authors have it open (see outsideWriteUpdate). */
  live?: Uint8Array;
}

export interface WriteResult {
  /** The stored state with the text applied; null without a state. */
  state: Uint8Array | null;
  tables: boolean;
}

/** Merges the states of one document, and reads the text it holds. */
export interface ReadTask {
  kind: "read";
  states: Uint8Array[];
  /** The text that blocks nobody changed are written back from. */
  base: SharedText;
  tables: boolean;
  /** New ids for sections, by the id they have. */
  newIds: [id: string, newId: string][];
  /** Yjs state vector of the open document, for `changes`. */
  liveVector: Uint8Array;
}

export interface ReadResult {
  /** The merged and repaired document. */
  state: Uint8Array;
  /** What the open document lacks of it, the repair included. */
  changes: Uint8Array;
  text: string;
  sections: { id: string; body: string }[];
  /** The new ids of the sections that the repair separated. */
  separated: string[];
}

export type MarkdownTask = WriteTask | ReadTask;
export type ResultOf<T extends MarkdownTask> = T extends WriteTask
  ? WriteResult
  : ReadResult;

export type MarkdownAnswer =
  | { result: WriteResult | ReadResult }
  | { error: { reason: RichTextErrorReason | null; message: string } };

export function convert(task: MarkdownTask): WriteResult | ReadResult {
  return task.kind === "write" ? write(task) : read(task);
}

function write({ written, tables, state, live }: WriteTask): WriteResult {
  const snapshot = parse(written, tables);
  if (!state) return { state: null, tables: snapshot.tables };
  const update = outsideWriteUpdate(state, COLLAB_FRAGMENT, snapshot.doc, live);
  return {
    state: Y.mergeUpdates([state, update]),
    tables: snapshot.tables,
  };
}

function read(task: ReadTask): ReadResult {
  const { states, base, tables, liveVector } = task;
  const merged = new Y.Doc();
  for (const state of states) Y.applyUpdate(merged, state);
  const fragment = merged.getXmlFragment(COLLAB_FRAGMENT);
  removeZeroCharacters(fragment);
  const schema = sharedSchema(base.sections !== null);
  const { separated } = repairSharedDocument(fragment, schema);
  const newIds = new Map(task.newIds);
  for (const node of fragment.toArray()) {
    if (!(node instanceof Y.XmlElement) || node.nodeName !== SECTION) continue;
    const newId = newIds.get(String(node.getAttribute("id")));
    if (newId !== undefined) node.setAttribute("id", newId);
  }
  const doc = readSharedDocument(fragment, schema);
  const snapshot = parse(base, tables);
  const text = serializeMarkdown(doc, snapshot);
  const sections = serializeSections(doc, text, snapshot);
  // A document can be within the limits while its Markdown is not, such as
  // one with a large table. Once stored, it would fail every later save.
  assertParseable(text, base.sections && sections, { tables });
  return {
    state: Y.encodeStateAsUpdate(merged),
    changes: Y.encodeStateAsUpdate(merged, liveVector),
    text,
    sections: sections.map(({ id, body }) => ({ id, body })),
    separated: separated.map(({ id }) => newIds.get(id) ?? id),
  };
}

const ZERO = "\0";
/** The value without zero characters, in the strings it holds too. */
function withoutZero(value: unknown): unknown {
  if (typeof value === "string") return value.replaceAll(ZERO, "");
  if (Array.isArray(value)) return value.map(withoutZero);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, held]) => [key, withoutZero(held)]),
  );
}

const hasZero = (value: unknown) =>
  JSON.stringify(value) !== JSON.stringify(withoutZero(value));

/**
 * PostgreSQL can't store the character U+0000, which nobody can type but a
 * paste or a program can send.
 */
function removeZeroCharacters(parent: Y.XmlFragment): void {
  for (const child of parent.toArray()) {
    if (child instanceof Y.XmlText) removeZerosFrom(child);
    if (!(child instanceof Y.XmlElement)) continue;
    const attributes = child.getAttributes() as Record<string, unknown>;
    for (const [name, value] of Object.entries(attributes)) {
      if (hasZero(value)) {
        child.setAttribute(name, withoutZero(value) as string);
      }
    }
    removeZeroCharacters(child);
  }
}

function removeZerosFrom(text: Y.XmlText): void {
  let at = 0;
  const runs = text.toDelta() as {
    insert: unknown;
    attributes?: Record<string, unknown>;
  }[];
  for (const { insert, attributes } of runs) {
    if (typeof insert !== "string") {
      at += 1;
      continue;
    }
    if (hasZero(attributes)) {
      const clean = withoutZero(attributes) as Record<string, object>;
      text.format(at, insert.length, clean);
    }
    for (const part of insert.split(/(\0+)/)) {
      if (part.startsWith(ZERO)) text.delete(at, part.length);
      else at += part.length;
    }
  }
}

/** Parsed texts kept, because each save starts from the one before it. */
const KEPT_PARSES = 8;
const parses = new Map<string, MarkdownSnapshot>();

function parse(
  { text, sections }: SharedText,
  tables: boolean | undefined,
): MarkdownSnapshot {
  const key = JSON.stringify([text, sections, tables ?? null]);
  let snapshot = parses.get(key);
  if (!snapshot) {
    // Grant counts stay out of the shared document, where they would be out
    // of date, and each change to one would be merged as an edit.
    const drafts: DraftSection[] | null =
      sections &&
      sections.map(({ id, body }) => ({ id, body, grantCount: null }));
    snapshot = parseMarkdown(sharedSchema(sections !== null), text, drafts, {
      tables,
    });
  }
  parses.delete(key);
  parses.set(key, snapshot);
  if (parses.size > KEPT_PARSES) parses.delete(parses.keys().next().value!);
  return snapshot;
}

function answer(task: MarkdownTask): MarkdownAnswer {
  try {
    return { result: convert(task) };
  } catch (error) {
    return {
      error: {
        reason: error instanceof RichTextError ? error.reason : null,
        message: (error as Error).message,
      },
    };
  }
}

// Vitest can run in worker threads too, so having a parent isn't enough.
if ((workerData as { markdownThread?: true } | null)?.markdownThread) {
  parentPort!.on("message", (task: MarkdownTask) =>
    parentPort!.postMessage(answer(task)),
  );
}
