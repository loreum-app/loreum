"use client";

import { useEffect, useRef, useState } from "react";
import { useEditor, type Editor } from "@tiptap/react";
import {
  RichTextError,
  documentExtensions,
  loadMarkdown,
  markerIds,
  sectionsInText,
  serializeMarkdown,
  serializeSections,
  type DraftSection,
  type MarkdownSnapshot,
} from "@loreum/rich-text";
import type { RichTextImages } from "../references/image-context";
import { ReferenceSourceTextarea } from "../references/reference-source-textarea";
import { useOffersSecretSections } from "@/lib/project-context";
import { editorExtensions } from "./editor-extensions";
import {
  EditorFrame,
  editableAttributes,
  type EditorMode,
} from "./editor-frame";

export interface RichTextEditorProps extends RichTextImages {
  projectSlug: string;
  /** Markdown with [[references]]. */
  value: string;
  /**
   * Called with new Markdown after each edit; never called for an unchanged
   * document. `sections` is what the text's markers stand for, and is empty
   * for a field without secret sections.
   */
  onValueChange: (value: string, sections: DraftSection[]) => void;
  /**
   * The secret sections of a field that can hold them. Leave it out, or pass
   * null, for any other field: the editor then offers none and keeps a marker
   * line as it is written.
   */
  sections?: readonly DraftSection[] | null;
  placeholder?: string;
  /** Minimum height in lines of text. */
  rows?: number;
  /** Lets a <label htmlFor> name the editor. */
  id?: string;
  "aria-label"?: string;
  className?: string;
  autoFocus?: boolean;
  /**
   * Leaves the formatting buttons out, for short text in a narrow panel. The
   * keyboard shortcuts, "[[", and pasted images still work.
   */
  hideToolbar?: boolean;
}

/** Tells apart the values an editor can hold. */
function reportKey(
  value: string,
  sections: readonly DraftSection[] | null,
): string {
  return JSON.stringify([value, sections]);
}

/**
 * A rich text editor for Markdown with [[references]]. It reads and writes
 * Markdown: `value` is Markdown and `onValueChange` receives Markdown, with
 * unchanged parts written exactly as they were. A "Markdown" toggle shows the
 * source text.
 */
export function RichTextEditor(props: RichTextEditorProps) {
  // The document model is fixed when an editor is made, so a form that learns
  // later whether its field can hold sections gets a new one.
  const sectioned = props.sections != null;
  return <MarkdownEditor key={String(sectioned)} {...props} />;
}

function MarkdownEditor({
  projectSlug,
  value,
  onValueChange,
  sections = null,
  placeholder,
  rows = 4,
  id,
  "aria-label": ariaLabel,
  className,
  autoFocus,
  hideToolbar,
  onUploadImage,
  resolveImageSrc,
}: RichTextEditorProps) {
  // The snapshot the editor was loaded from, and the Markdown it last reported.
  const snapshotRef = useRef<MarkdownSnapshot | null>(null);
  const reportedRef = useRef<string | null>(null);
  const sectioned = sections !== null;
  const offersSections = useOffersSecretSections() && sectioned;

  const [mode, setMode] = useState<EditorMode>("rich");
  // The text can't be shown with formatting, only as Markdown.
  const [tooComplex, setTooComplex] = useState(false);
  // The value from which a change was made that can't be written as Markdown.
  const [unsavedFrom, setUnsavedFrom] = useState<string | null>(null);

  const [extensions] = useState(() =>
    editorExtensions(
      documentExtensions({ sections: sectioned }),
      placeholder ?? "",
    ),
  );

  const report = (current: Editor) => {
    const snapshot = snapshotRef.current;
    if (reportedRef.current === null || !snapshot) return;
    const { doc } = current.state;
    let markdown: string;
    let written: DraftSection[] | null;
    try {
      markdown = serializeMarkdown(doc, snapshot);
      written = sectioned ? serializeSections(doc, markdown, snapshot) : null;
    } catch (error) {
      if (!(error instanceof RichTextError)) throw error;
      setUnsavedFrom(reportedRef.current);
      return;
    }
    setUnsavedFrom(null);
    const reported = reportKey(markdown, written);
    if (reported === reportedRef.current) return;
    reportedRef.current = reported;
    onValueChange(markdown, written ?? []);
  };

  const editor = useEditor({
    immediatelyRender: false,
    autofocus: autoFocus ? "end" : false,
    extensions,
    editorProps: { attributes: editableAttributes(ariaLabel) },
    onUpdate: ({ editor }) => report(editor),
  });

  // Loads `value` whenever it differs from what the editor last reported:
  // on first render, after a reset by the page, and on leaving source mode.
  const current = reportKey(value, sections);
  useEffect(() => {
    if (!editor || mode !== "rich" || current === reportedRef.current) return;
    try {
      snapshotRef.current = loadMarkdown(editor, value, sections);
      reportedRef.current = current;
    } catch (error) {
      if (!(error instanceof RichTextError)) throw error;
      // Only loading a text into the editor tells whether it can be shown.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTooComplex(true);
      setMode("source");
    }
  }, [editor, value, sections, current, mode]);

  const toggleMode = () => {
    // Leaving source mode reloads the editor from the edited text.
    if (mode === "source") reportedRef.current = null;
    else setTooComplex(false);
    setMode(mode === "rich" ? "source" : "rich");
  };

  return (
    <EditorFrame
      projectSlug={projectSlug}
      editor={editor}
      mode={mode}
      onToggleMode={toggleMode}
      offersSections={offersSections}
      rows={rows}
      id={id}
      className={className}
      hideToolbar={hideToolbar}
      onUploadImage={onUploadImage}
      resolveImageSrc={resolveImageSrc}
    >
      {mode === "source" && tooComplex && (
        <p role="status" className="px-3 pt-2 text-xs text-muted-foreground">
          This text is too complex to show with formatting. You can edit it here
          as Markdown.
        </p>
      )}
      {mode === "source" && sectioned && markerIds(value).length > 0 && (
        <p className="px-3 pt-2 text-xs text-muted-foreground">
          Each line that starts with <code>&lt;!-- loreum:section</code> holds
          the place of a secret section. Deleting the line deletes the section.{" "}
          {tooComplex
            ? "You can edit the text of each section below."
            : "To edit its text, switch Markdown off."}
        </p>
      )}
      {mode === "source" && (
        <ReferenceSourceTextarea
          projectSlug={projectSlug}
          id={id}
          aria-label={ariaLabel}
          value={value}
          // The sections stay with the text while a marker is moved; a save
          // leaves out the ones without a marker.
          onValueChange={(text) => onValueChange(text, [...(sections ?? [])])}
          rows={Math.max(rows, 3)}
          placeholder={placeholder}
          // Someone who switches to Markdown goes on typing.
          autoFocus={autoFocus || !tooComplex}
          className="min-h-0 flex-1 rounded-t-none border-0 font-mono text-sm focus-visible:ring-0 dark:bg-transparent"
        />
      )}
      {mode === "source" &&
        tooComplex &&
        sectionsInText(value, sections ?? []).map((section, i) => (
          <div key={section.id} className="border-t">
            <p className="px-3 pt-2 text-xs text-muted-foreground">
              Secret section {i + 1}
            </p>
            <ReferenceSourceTextarea
              projectSlug={projectSlug}
              aria-label={`Secret section ${i + 1}`}
              value={section.body}
              onValueChange={(body) =>
                onValueChange(
                  value,
                  (sections ?? []).map((one) =>
                    one.id === section.id ? { ...one, body } : one,
                  ),
                )
              }
              rows={3}
              className="rounded-t-none border-0 font-mono text-sm focus-visible:ring-0 dark:bg-transparent"
            />
          </div>
        ))}
      {unsavedFrom === current && mode === "rich" && (
        <p
          role="alert"
          className="border-t px-3 py-1.5 text-xs text-destructive"
        >
          Your last changes can&apos;t be saved, because the text has too many
          lists or quotes inside one another. Undo the last change to go on.
        </p>
      )}
    </EditorFrame>
  );
}
