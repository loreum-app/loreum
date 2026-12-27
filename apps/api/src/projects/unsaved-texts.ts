import { formatReference } from "@loreum/references";
import { COLLAB_FRAGMENT } from "@loreum/types";
import {
  applyUpdate,
  Doc,
  mergeUpdates,
  XmlElement,
  XmlFragment,
  XmlText,
} from "yjs";
import type { Prisma } from "../../generated/prisma/client";

/** A text whose latest words were kept apart from its record (co-editing). */
export interface UnsavedText {
  id: string;
  /** The record whose text it is, and the field. */
  model: string;
  recordId: string;
  field: string;
  /** Why it isn't saved; null when the server stopped before saving it. */
  reason: string | null;
  message: string | null;
  /** All its words with those not saved, secret sections included. */
  text: string;
  /** The same as the shared document: a Yjs update, in base64. */
  state: string;
}

/** The project's texts with unsaved words, in id order, `take` at most. */
export async function readUnsavedTexts(
  db: Prisma.TransactionClient,
  where: Prisma.TextDocumentWhereInput,
  take: number,
): Promise<UnsavedText[]> {
  const rows = await db.textDocument.findMany({
    where: { ...where, unsavedState: { not: null } },
    orderBy: { id: "asc" },
    take,
    select: {
      id: true,
      model: true,
      targetId: true,
      field: true,
      unsavedReason: true,
      unsavedMessage: true,
      state: true,
      unsavedState: true,
    },
  });
  return rows.map(({ id, model, targetId, field, ...row }) => {
    const state = mergeUpdates([row.state, row.unsavedState!]);
    return {
      id,
      model,
      recordId: targetId,
      field,
      reason: row.unsavedReason,
      message: row.unsavedMessage,
      text: wordsOf(state),
      state: Buffer.from(state).toString("base64"),
    };
  });
}

/**
 * The words of a shared document, an empty line between its paragraphs. It
 * isn't written as Markdown, which can be the reason it wasn't saved.
 */
function wordsOf(state: Uint8Array): string {
  const document = new Doc();
  applyUpdate(document, state);
  const lines: string[] = [];
  let line = "";
  const endLine = () => {
    if (line) lines.push(line);
    line = "";
  };
  // A list instead of recursion, because a document that isn't saved can be
  // nested deeper than the call stack. The next part is the last one.
  const parts: unknown[] = [document.getXmlFragment(COLLAB_FRAGMENT)];
  while (parts.length) {
    const part = parts.pop();
    if (part instanceof XmlText) {
      for (const { insert } of part.toDelta() as { insert: unknown }[]) {
        if (typeof insert === "string") line += insert;
      }
    } else if (part instanceof XmlElement && isInline(part)) {
      line += inlineWords(part);
    } else if (part instanceof XmlFragment) {
      endLine();
      if (part instanceof XmlElement && part.nodeName === "markdownBlock") {
        lines.push(attributesOf(part).source ?? "");
      }
      for (const child of part.toArray().reverse()) parts.push(child);
    }
  }
  endLine();
  document.destroy();
  return lines.join("\n\n");
}

const attributesOf = (element: XmlElement) =>
  element.getAttributes() as Record<string, string | undefined>;

const INLINE = ["reference", "image", "markdownInline", "hardBreak"];
const isInline = ({ nodeName }: XmlElement) => INLINE.includes(nodeName);

function inlineWords(element: XmlElement): string {
  const { target, label, src, alt, source } = attributesOf(element);
  switch (element.nodeName) {
    case "reference":
      return formatReference(target ?? "", label ?? null);
    case "image":
      return `![${alt ?? ""}](${src ?? ""})`;
    case "markdownInline":
      return source ?? "";
    default:
      return "\n";
  }
}
