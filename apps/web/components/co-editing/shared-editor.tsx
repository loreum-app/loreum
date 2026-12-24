"use client";

import { useEffect, useRef, useState } from "react";
import { useEditor, useEditorState } from "@tiptap/react";
import { Collaboration } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { RichTextError, serializeMarkdown } from "@loreum/rich-text";
import { sharedDocumentExtensions } from "@loreum/rich-text/shared";
import { markerIds } from "@loreum/rich-text/section-markers";
import { COLLAB_FRAGMENT } from "@loreum/types";
import { countWords } from "@loreum/references";
import { holdsSections, sharedSchema } from "@/lib/co-editing/document-text";
import type { OpenDocument, SharedText } from "@/lib/co-editing/shared-text";
import { useOffersSecretSections } from "@/lib/project-context";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { ReferenceSourceTextarea } from "../references/reference-source-textarea";
import { editorExtensions } from "../rich-text/editor-extensions";
import { EditorFrame, editableAttributes } from "../rich-text/editor-frame";
import { renderCaret, selectionAttributes } from "./carets";
import { MarkdownDraft } from "./markdown-draft";
import { UndoSteps } from "./undo-steps";

export interface SharedEditorProps {
  text: SharedText;
  open: OpenDocument;
  readOnly: boolean;
  /** The text's name, for screen readers. */
  label: string;
  placeholder?: string;
  rows?: number;
  className?: string;
  autoFocus?: boolean;
  /** Called with the number of words, soon after it may have changed. */
  onWordCount?: (words: number) => void;
}

/** How long typing pauses before Markdown is written into the document. */
const MARKDOWN_PAUSE_MS = 800;
const WORD_COUNT_MS = 500;

/**
 * How far the caret stays from the edges while typing, in pixels. The row
 * with the status, and a phone's navigation, cover the lines below that.
 */
const CARET_MARGIN = { top: 5, right: 5, bottom: 120, left: 5 };

/** The Markdown view as it is open. */
interface MarkdownView {
  draft: MarkdownDraft;
  value: string;
  tooComplex: boolean;
}

/** The editor of one open document. Give it the document's guid as its key. */
export function SharedEditor({
  text,
  open: { document, provider },
  readOnly,
  label,
  placeholder,
  rows = 4,
  className,
  autoFocus,
  onWordCount,
}: SharedEditorProps) {
  const sections = holdsSections(text.place.model);
  const offersSections = useOffersSecretSections() && sections;
  const [markdown, setMarkdown] = useState<MarkdownView | null>(null);
  const [markdownRefused, setMarkdownRefused] = useState(false);
  // What write() reads, since the page can call it at any moment.
  const typed = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [extensions] = useState(() => [
    ...editorExtensions(
      sharedDocumentExtensions({ sections }),
      placeholder ?? "",
    ),
    Collaboration.configure({
      document,
      field: COLLAB_FRAGMENT,
      // Editing pauses until the server's repair arrives; without this, the
      // damaged part would be deleted for everyone.
      ySyncOptions: { onInvalidContent: () => {} },
    }),
    CollaborationCaret.configure({
      provider,
      // The server writes the name that others see.
      user: {},
      render: (user) => renderCaret(user, text.userId),
      selectionRender: selectionAttributes,
    }),
    UndoSteps,
  ]);

  const editor = useEditor({
    immediatelyRender: false,
    autofocus: autoFocus ? "end" : false,
    editable: !readOnly,
    extensions,
    editorProps: {
      attributes: editableAttributes(label),
      scrollThreshold: CARET_MARGIN,
      scrollMargin: CARET_MARGIN,
    },
  });

  const canType = useEditorState({
    editor,
    selector: ({ editor: current }) => current?.isEditable ?? true,
  });
  const repairing = !readOnly && !canType;

  useEffect(() => {
    if (!editor || !onWordCount) return;
    let waiting: ReturnType<typeof setTimeout> | null = null;
    const count = () => {
      waiting = null;
      if (!editor.isDestroyed) onWordCount(wordsIn(editor.state.doc));
    };
    const later = () => {
      waiting ??= setTimeout(count, WORD_COUNT_MS);
    };
    count();
    editor.on("update", later);
    return () => {
      editor.off("update", later);
      if (waiting) clearTimeout(waiting);
    };
  }, [editor, onWordCount]);

  const stopTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  // The rest is written when the editor closes. What can't be written was
  // asked about before (see the guard below).
  useEffect(
    () => () => {
      stopTimer();
      text.writeWords();
      text.setUnwritten(null);
    },
    [text],
  );

  useUnsavedChangesGuard(markdown?.tooComplex === true);

  const openMarkdown = () => {
    try {
      const draft = new MarkdownDraft(document, sharedSchema(sections));
      typed.current = draft.text;
      setMarkdownRefused(false);
      setMarkdown({ draft, value: draft.text, tooComplex: false });
    } catch (error) {
      if (!(error instanceof RichTextError)) throw error;
      setMarkdownRefused(true);
    }
  };

  const changeMarkdown = (value: string) => {
    if (!markdown) return;
    const { draft } = markdown;
    typed.current = value;
    setMarkdown((view) => view && { ...view, value });
    text.setUnwritten({
      write: () => {
        try {
          draft.write(typed.current);
          setMarkdown((view) => view && { ...view, tooComplex: false });
          return null;
        } catch (error) {
          if (!(error instanceof RichTextError)) throw error;
          setMarkdown((view) => view && { ...view, tooComplex: true });
          return typed.current;
        }
      },
    });
    stopTimer();
    timer.current = setTimeout(() => text.writeWords(), MARKDOWN_PAUSE_MS);
  };

  const closeMarkdown = () => {
    stopTimer();
    if (text.writeWords() === null) setMarkdown(null);
  };

  const shown = readOnly ? null : markdown;

  return (
    <EditorFrame
      projectSlug={text.place.projectSlug}
      editor={editor}
      mode={shown ? "source" : "rich"}
      onToggleMode={markdown ? closeMarkdown : openMarkdown}
      offersSections={offersSections}
      rows={rows}
      className={className}
      hideToolbar={readOnly}
    >
      {shown && (
        <>
          <p className="px-3 pt-2 text-xs text-muted-foreground">
            What others write now appears when you switch Markdown off.
            {markerIds(shown.value).length > 0 && (
              <>
                {" "}
                Each line that starts with <code>
                  &lt;!-- loreum:section
                </code>{" "}
                holds the place of a secret section. Deleting the line deletes
                the section.
              </>
            )}
          </p>
          <ReferenceSourceTextarea
            projectSlug={text.place.projectSlug}
            aria-label={label}
            value={shown.value}
            onValueChange={changeMarkdown}
            rows={Math.max(rows, 3)}
            placeholder={placeholder}
            autoFocus
            className="min-h-0 flex-1 rounded-t-none border-0 font-mono text-sm focus-visible:ring-0 dark:bg-transparent"
          />
          {shown.tooComplex && (
            <p
              role="alert"
              className="border-t px-3 py-1.5 text-xs text-destructive"
            >
              Your last changes can&apos;t be saved, because the text is too
              complex: it has too many paragraphs, too many lists or quotes
              inside one another, or too large a table. Make it simpler to go
              on.
            </p>
          )}
        </>
      )}
      {markdownRefused && repairing && (
        <p role="status" className="border-t px-3 py-1.5 text-xs">
          Markdown opens once the text is repaired.
        </p>
      )}
      {repairing && (
        <p role="status" className="border-t px-3 py-1.5 text-xs">
          This text is being repaired. You can go on writing in a moment.
        </p>
      )}
    </EditorFrame>
  );
}

function wordsIn(doc: Parameters<typeof serializeMarkdown>[0]): number {
  try {
    return countWords(serializeMarkdown(doc));
  } catch (error) {
    if (!(error instanceof RichTextError)) throw error;
    return countWords(doc.textBetween(0, doc.content.size, " ", " "));
  }
}
