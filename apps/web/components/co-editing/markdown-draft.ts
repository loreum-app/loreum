import { applyUpdate, Doc, encodeStateAsUpdate, mergeUpdates } from "yjs";
import type { Node, Schema } from "@tiptap/pm/model";
import {
  parseMarkdown,
  serializeMarkdown,
  serializeSections,
  type DraftSection,
} from "@loreum/rich-text";
import {
  outsideWriteUpdate,
  readSharedDocument,
} from "@loreum/rich-text/shared";
import { COLLAB_FRAGMENT } from "@loreum/types";

/** The origin of changes made as Markdown. */
const MARKDOWN = "markdown";

/**
 * A shared text while its author edits it as Markdown. The text is that of
 * the moment it was opened, and each write brings the author's changes since
 * then into the document, among what others wrote in the meantime.
 */
export class MarkdownDraft {
  readonly text: string;
  private readonly sections: DraftSection[];
  private readonly tables: boolean | undefined;
  private written: Uint8Array;

  /** Throws RichTextError while the document is damaged. */
  constructor(
    private readonly document: Doc,
    private readonly schema: Schema,
  ) {
    this.written = encodeStateAsUpdate(document);
    const copy = new Doc();
    applyUpdate(copy, this.written);
    const doc = readSharedDocument(
      copy.getXmlFragment(COLLAB_FRAGMENT),
      schema,
    );
    this.text = serializeMarkdown(doc);
    // The bodies of the same moment: a later one would count as a change that
    // the author made here.
    this.sections = serializeSections(
      doc,
      this.text,
      parseMarkdown(schema, "", []),
    ).map((section) => ({ ...section, grantCount: null }));
    // Tables stay tables, and the plain lines of a text that has too many
    // stay lines, unless the author changes them.
    this.tables = hasTable(doc)
      ? true
      : hasTable(parseMarkdown(schema, this.text, this.sections).doc)
        ? false
        : undefined;
  }

  /** Throws RichTextError, and writes nothing, when `text` is too complex. */
  write(text: string): void {
    const { doc } = parseMarkdown(this.schema, text, this.sections, {
      tables: this.tables,
    });
    const update = outsideWriteUpdate(
      this.written,
      COLLAB_FRAGMENT,
      doc,
      encodeStateAsUpdate(this.document),
    );
    this.written = mergeUpdates([this.written, update]);
    applyUpdate(this.document, update, MARKDOWN);
  }
}

function hasTable(doc: Node): boolean {
  let found = false;
  doc.descendants((node) => {
    found ||= node.type.name === "table";
    return !found;
  });
  return found;
}
