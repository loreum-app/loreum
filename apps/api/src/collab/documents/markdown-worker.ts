import { parentPort, workerData } from "node:worker_threads";
import { getSchema } from "@tiptap/core";
import {
  parseMarkdown,
  RichTextError,
  type DraftSection,
  type MarkdownSnapshot,
  type RichTextErrorReason,
} from "@loreum/rich-text";
import {
  outsideWriteUpdate,
  sharedDocumentExtensions,
} from "@loreum/rich-text/shared";
import { COLLAB_FRAGMENT } from "@loreum/types";

/*
 * The slow conversions of shared texts. MarkdownThread calls them directly
 * for a short text, and starts this file as a worker thread for a long one.
 * Node runs this file as it is in tests, so it imports only packages and has
 * no syntax that needs a compiler.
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

export interface ParseTask {
  kind: "parse";
  text: string;
  /** Null for a text that can't hold sections. */
  sections: { id: string; body: string }[] | null;
  /** How the document reads tables; left out for a new document. */
  tables?: boolean;
}

export interface ChangeTask {
  kind: "change";
  state: Uint8Array;
  /** A document of the shared schema, as ProseMirror's JSON. */
  doc: unknown;
  sections: boolean;
}

export type MarkdownTask = ParseTask | ChangeTask;

/** A MarkdownSnapshot without its nodes, which can't be sent to a thread. */
export interface SnapshotMessage {
  doc: unknown;
  ranges: [start: number, end: number][];
  sections: [id: string, body: SnapshotMessage][];
  rest: Omit<MarkdownSnapshot, "doc" | "blocks" | "sections">;
}

export type MarkdownAnswer =
  | { snapshot: SnapshotMessage }
  | { update: Uint8Array }
  | { error: { reason: RichTextErrorReason | null; message: string } };

export function parseShared(task: ParseTask): MarkdownSnapshot {
  const { text, sections, tables } = task;
  // Grant counts stay out of the shared document, where they would be out of
  // date, and each change to one would be merged as an edit.
  const drafts: DraftSection[] | null =
    sections &&
    sections.map(({ id, body }) => ({ id, body, grantCount: null }));
  return parseMarkdown(sharedSchema(sections !== null), text, drafts, {
    tables,
  });
}

export function changeShared({ state, doc, sections }: ChangeTask): Uint8Array {
  return outsideWriteUpdate(
    state,
    COLLAB_FRAGMENT,
    sharedSchema(sections).nodeFromJSON(doc),
  );
}

function messageOf(snapshot: MarkdownSnapshot): SnapshotMessage {
  const { doc, blocks, sections, ...rest } = snapshot;
  return {
    doc: doc.toJSON(),
    ranges: blocks.map(({ start, end }) => [start, end]),
    sections: [...sections].map(([id, body]) => [id, messageOf(body)]),
    rest,
  };
}

function answer(task: MarkdownTask): MarkdownAnswer {
  try {
    return task.kind === "parse"
      ? { snapshot: messageOf(parseShared(task)) }
      : { update: changeShared(task) };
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
