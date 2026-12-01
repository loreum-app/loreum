"use client";

import {
  RichTextEditor,
  type RichTextEditorProps,
} from "@/components/rich-text/rich-text-editor";

/**
 * The editor for long text across the app: rich text that reads and writes
 * Markdown with [[references]]. Typing "[[" suggests records to link; Ctrl+K
 * links the selection to a record or a URL; "Markdown" shows the source.
 * Single-line fields use a plain input instead.
 */
export function ReferenceTextarea(props: RichTextEditorProps) {
  return <RichTextEditor {...props} />;
}
