"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  EditorContent,
  getMarkRange,
  type Editor,
  type Range,
} from "@tiptap/react";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { exitSuggestion } from "@tiptap/suggestion";
import { referenceKey, splitTarget } from "@loreum/references";
import { deleteAcrossSections, onOneSide } from "@loreum/rich-text";
import { cn } from "@/lib/utils";
import { RecordPicker, useRecordPicker } from "../references/record-picker";
import { CaretPanel, caretPanelWidth } from "./caret-panel";
import {
  useRichTextImages,
  type RichTextImages,
} from "../references/image-context";
import { imageSource } from "../references/image-source";
import {
  connectHooks,
  referenceSuggestionKey,
  uploadPosition,
  uploadsKey,
} from "./editor-extensions";
import { EditorViewContext } from "./node-views";
import { LinkPanel, type LinkKind, type LinkPanelStart } from "./link-panel";
import { Toolbar } from "./toolbar";
import "../markdown.css";
import "./rich-text.css";

/** Attributes of the editable element, for useEditor's editorProps. */
export function editableAttributes(ariaLabel?: string): Record<string, string> {
  return {
    class: "markdown-content rich-text-content",
    role: "textbox",
    "aria-multiline": "true",
    ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
  };
}

export type EditorMode = "rich" | "source";

export interface EditorFrameProps extends RichTextImages {
  projectSlug: string;
  /** Made with editorExtensions. */
  editor: Editor | null;
  mode: EditorMode;
  onToggleMode: () => void;
  /** Offers to make secret sections. */
  offersSections: boolean;
  /** Minimum height in lines of text. */
  rows?: number;
  /** Lets a <label htmlFor> name the editor. */
  id?: string;
  className?: string;
  hideToolbar?: boolean;
  /** Shown under the text: the Markdown view, and messages. */
  children?: React.ReactNode;
}

interface SuggestionState {
  range: Range;
  query: string;
  /** The panel width, measured when the menu opened. */
  width: number;
}

interface LinkState {
  start: LinkPanelStart;
  range: Range;
  width: number;
}

function imageFiles(files: FileList | null | undefined): File[] {
  return Array.from(files ?? []).filter((f) => f.type.startsWith("image/"));
}

// ── Editing commands ──

function insertReference(
  editor: Editor,
  range: Range,
  target: string,
  label: string | null,
) {
  const { state } = editor;
  const marks = state.doc
    .resolve(range.from)
    .marks()
    .filter((m) => m.type.name !== "link");
  const node = state.schema.nodes.reference!.create(
    { target, label },
    null,
    marks,
  );
  const tr = state.tr.replaceWith(range.from, range.to, node);
  tr.setSelection(TextSelection.create(tr.doc, range.from + node.nodeSize));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}

/** True when shown text adds nothing to the target, so [[Target]] is enough. */
function sameName(shownText: string, target: string): boolean {
  const key = referenceKey(shownText);
  return (
    key === referenceKey(target) ||
    key === referenceKey(splitTarget(target).name)
  );
}

function linkStartFor(
  editor: Editor,
  kind: LinkKind | undefined,
): { start: LinkPanelStart; range: Range } {
  const { state } = editor;
  const { selection, schema } = state;

  if (
    selection instanceof NodeSelection &&
    selection.node.type.name === "reference"
  ) {
    const target = selection.node.attrs.target as string;
    const label = selection.node.attrs.label as string | null;
    return {
      range: { from: selection.from, to: selection.to },
      start: {
        kind: kind ?? "record",
        query: target,
        url: "",
        shownText: label ?? splitTarget(target).name,
        existing: "record",
      },
    };
  }

  const linkRange = getMarkRange(
    state.doc.resolve(selection.from),
    schema.marks.link!,
  );
  if (linkRange && editor.isActive("link")) {
    const text = state.doc.textBetween(linkRange.from, linkRange.to, " ");
    return {
      range: linkRange,
      start: {
        kind: kind ?? "url",
        query: text,
        url: (editor.getAttributes("link").href as string | undefined) ?? "",
        shownText: text,
        existing: "url",
      },
    };
  }

  // A link is one piece of text, so it can't take in both secret and ordinary
  // words.
  const range = onOneSide(state.doc, selection);
  const text = state.doc.textBetween(range.from, range.to, " ");
  const looksLikeUrl = /^(https?:\/\/|www\.)\S+$/i.test(text.trim());
  return {
    range,
    start: {
      kind: kind ?? (looksLikeUrl ? "url" : "record"),
      query: looksLikeUrl ? "" : text,
      url: looksLikeUrl ? text.trim() : "",
      shownText: text,
      existing: null,
    },
  };
}

/**
 * The box around an editor's text: the formatting buttons, the menu of
 * records to link, the link panel, and image uploads.
 */
export function EditorFrame({
  projectSlug,
  editor,
  mode,
  onToggleMode,
  offersSections,
  rows = 4,
  id,
  className,
  hideToolbar = false,
  onUploadImage: onUploadImageProp,
  resolveImageSrc: resolveImageSrcProp,
  children,
}: EditorFrameProps) {
  const images = useRichTextImages();
  const onUploadImage = onUploadImageProp ?? images.onUploadImage;
  const resolveImageSrc = resolveImageSrcProp ?? images.resolveImageSrc;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const suggestionPanelRef = useRef<HTMLDivElement>(null);

  const [suggestion, setSuggestion] = useState<SuggestionState | null>(null);
  const [link, setLink] = useState<LinkState | null>(null);
  const [uploads, setUploads] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);

  /** Closes the [[ menu; typing more in the same [[ keeps it closed. */
  const dismissSuggestion = () => {
    if (!editor) return;
    exitSuggestion(editor.view, referenceSuggestionKey);
    editor.view.focus();
  };

  const picker = useRecordPicker({
    projectSlug,
    query: suggestion?.query ?? "",
    enabled: Boolean(suggestion),
    tabSwitchesType: true,
    onChoose: (target) => {
      if (editor && suggestion) {
        insertReference(editor, suggestion.range, target, null);
      }
    },
    onClose: dismissSuggestion,
  });
  const suggestionsOpen = Boolean(suggestion) && picker.options.length > 0;

  /** Replaces what was typed after "[[" with the search field's text. */
  const setSuggestionQuery = (text: string) => {
    if (!editor || !suggestion) return;
    const from = suggestion.range.from + 2;
    const tr = editor.state.tr.insertText(text, from, suggestion.range.to);
    tr.setSelection(TextSelection.create(tr.doc, from + text.length));
    editor.view.dispatch(tr);
  };

  // A <label htmlFor={id}> names the editor and focuses it when clicked.
  useEffect(() => {
    if (!editor || !id) return;
    const label = document.querySelector<HTMLLabelElement>(
      `label[for="${CSS.escape(id)}"]`,
    );
    if (!label) return;
    if (!label.id) label.id = `${id}-label`;
    editor.view.dom.setAttribute("aria-labelledby", label.id);
    const focus = () => {
      if (mode === "rich") editor.commands.focus();
    };
    label.addEventListener("click", focus);
    return () => label.removeEventListener("click", focus);
  }, [editor, id, mode]);

  // Suggestions are announced through the editable element, as a combobox would.
  const suggestionListId = picker.listId;
  const activeOptionId = suggestionsOpen
    ? picker.optionId(picker.active)
    : null;
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    dom.setAttribute("aria-autocomplete", "list");
    dom.setAttribute("aria-expanded", String(activeOptionId !== null));
    if (activeOptionId) {
      dom.setAttribute("aria-controls", suggestionListId);
      dom.setAttribute("aria-activedescendant", activeOptionId);
    } else {
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-activedescendant");
    }
  }, [editor, suggestionListId, activeOptionId]);

  /**
   * The viewport rectangle of document position `pos`, read when a panel is
   * placed, so the panel follows the text as the page scrolls.
   */
  const caretRectAt = (pos: number) => () => {
    if (!editor) return new DOMRect();
    const at = Math.min(pos, editor.state.doc.content.size);
    const coords = editor.view.coordsAtPos(at);
    return new DOMRect(coords.left, coords.top, 0, coords.bottom - coords.top);
  };

  const openLink = (kind?: LinkKind) => {
    if (!editor || mode !== "rich") return;
    const { start, range } = linkStartFor(editor, kind);
    setSuggestion(null);
    setLink({ start, range, width: caretPanelWidth(wrapperRef.current) });
  };

  const closeLink = () => {
    setLink(null);
    editor?.commands.focus();
  };

  const linkRecord = (target: string, shownText: string) => {
    if (!editor || !link) return;
    const text = shownText.trim();
    insertReference(
      editor,
      link.range,
      target,
      text && !sameName(text, target) ? text : null,
    );
    setLink(null);
  };

  const linkUrl = (href: string, shownText: string) => {
    if (!editor || !link) return;
    const { state } = editor;
    const { from, to } = link.range;
    const linkType = state.schema.marks.link!;
    const mark = linkType.create({ href });
    const current = state.doc.textBetween(from, to, " ");
    const text = shownText.trim() || current || href;
    let tr = state.tr;
    const plainText =
      from !== to &&
      text === current &&
      !(state.selection instanceof NodeSelection);
    if (plainText) {
      tr = tr.removeMark(from, to, linkType).addMark(from, to, mark);
      tr.setSelection(TextSelection.create(tr.doc, to));
    } else {
      const marks = mark.addToSet(
        state.doc
          .resolve(from)
          .marks()
          .filter((m) => m.type !== linkType),
      );
      tr = tr.replaceWith(from, to, state.schema.text(text, marks));
      tr.setSelection(TextSelection.create(tr.doc, from + text.length));
    }
    tr.removeStoredMark(linkType);
    editor.view.dispatch(tr.scrollIntoView());
    closeLink();
  };

  const removeLink = () => {
    if (!editor || !link) return;
    const { state } = editor;
    const { from, to } = link.range;
    const node = state.doc.nodeAt(from);
    if (link.start.existing === "record" && node?.type.name === "reference") {
      const label = node.attrs.label as string | null;
      const text = label ?? splitTarget(node.attrs.target as string).name;
      editor.view.dispatch(
        state.tr.replaceWith(from, to, state.schema.text(text, node.marks)),
      );
    } else {
      editor.view.dispatch(
        state.tr.removeMark(from, to, state.schema.marks.link!),
      );
    }
    closeLink();
  };

  const uploadFiles = async (files: File[], at: number | null) => {
    if (!editor || !onUploadImage) return;
    setUploadError(null);
    for (const file of files) {
      const key = {};
      let tr = editor.state.tr;
      if (at === null && !tr.selection.empty) {
        tr = deleteAcrossSections(editor.state) ?? tr.deleteSelection();
      }
      const pos = at ?? tr.selection.from;
      editor.view.dispatch(tr.setMeta(uploadsKey, { add: { key, pos } }));
      setUploads((n) => n + 1);
      try {
        const { id: imageId } = await onUploadImage(file);
        if (editor.isDestroyed) return;
        const done = editor.state.tr.setMeta(uploadsKey, { remove: { key } });
        const place = uploadPosition(editor, key);
        // The marker is gone if the text around it was deleted meanwhile.
        if (place !== null) {
          done.insert(
            place,
            editor.schema.nodes.image!.create({
              src: imageSource(imageId),
              alt: "",
            }),
          );
        }
        editor.view.dispatch(done);
      } catch (error) {
        if (editor.isDestroyed) return;
        editor.view.dispatch(
          editor.state.tr.setMeta(uploadsKey, { remove: { key } }),
        );
        const reason =
          error instanceof Error && error.message ? `: ${error.message}` : ".";
        setUploadError(`${file.name} could not be uploaded${reason}`);
      } finally {
        setUploads((n) => n - 1);
      }
    }
  };

  // The editor's plugins call these; they close over this render's state.
  useLayoutEffect(() => {
    if (!editor) return;
    connectHooks(editor, {
      onSuggestion: (next) => {
        if (!next) {
          // The menu's search field had focus (say, "]]" was typed into it):
          // the caret goes back to the text.
          if (suggestionPanelRef.current?.contains(document.activeElement)) {
            editor.view.focus();
          }
          setSuggestion(null);
          return;
        }
        setSuggestion((current) => ({
          range: next.range,
          query: next.query,
          width: current?.width ?? caretPanelWidth(wrapperRef.current),
        }));
      },
      // The suggestion plugin closes the menu on Escape itself.
      onSuggestionKey: (event) =>
        Boolean(suggestion) &&
        event.key !== "Escape" &&
        picker.handleKey(event),
      openLink: () => openLink(),
      pasteFiles: (event) => {
        const files = imageFiles(event.clipboardData?.files);
        if (!files.length || !onUploadImage) return false;
        event.preventDefault();
        void uploadFiles(files, null);
        return true;
      },
      dropFiles: (view, event, moved) => {
        if (moved) return false;
        const files = imageFiles(event.dataTransfer?.files);
        if (!files.length || !onUploadImage) return false;
        event.preventDefault();
        const at = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        void uploadFiles(files, at?.pos ?? null);
        return true;
      },
    });
  });

  const toggleMode = () => {
    setSuggestion(null);
    setLink(null);
    onToggleMode();
  };

  return (
    <EditorViewContext.Provider
      value={{
        projectSlug,
        resolveImageSrc,
        editReference: () => openLink("record"),
      }}
    >
      <div
        ref={wrapperRef}
        className={cn(
          "rich-text-editor relative flex min-w-0 flex-col rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input-fill/30",
          className,
        )}
        style={{ "--rich-text-rows": rows } as React.CSSProperties}
        // Focus leaving the editor and its menus hides the [[ menu; typing
        // in the same [[ again shows it.
        // The menu is portalled, so it is checked apart from the editor box.
        onBlur={(e) => {
          const to = e.relatedTarget;
          if (
            !e.currentTarget.contains(to) &&
            !suggestionPanelRef.current?.contains(to)
          ) {
            setSuggestion(null);
          }
        }}
      >
        {!hideToolbar && (
          <Toolbar
            editor={editor}
            mode={mode}
            onToggleMode={toggleMode}
            onLink={() => openLink()}
            onReference={() => openLink("record")}
            onImage={
              onUploadImage ? () => fileInputRef.current?.click() : undefined
            }
            secretSections={offersSections}
          />
        )}

        <EditorContent
          editor={editor}
          className={cn(
            "flex min-h-0 flex-1 flex-col",
            mode !== "rich" && "hidden",
          )}
        />
        {children}

        {onUploadImage && (
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              const files = imageFiles(e.target.files);
              e.target.value = "";
              if (files.length) void uploadFiles(files, null);
            }}
          />
        )}

        {suggestion && (
          <CaretPanel
            caretRect={caretRectAt(suggestion.range.from)}
            scrollElement={editor?.view.dom ?? null}
            width={suggestion.width}
            label="Link to a record"
            panelRef={suggestionPanelRef}
            // Clicks inside the menu keep the caret in the text, except in
            // the search field, which takes focus to be typed in.
            onMouseDown={(e) => {
              if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
            }}
          >
            <RecordPicker
              picker={picker}
              onQueryChange={setSuggestionQuery}
              emptyHint="Nothing in this world matches. Finish with ]] to link it anyway."
            />
          </CaretPanel>
        )}

        {link && (
          <LinkPanel
            projectSlug={projectSlug}
            start={link.start}
            caretRect={caretRectAt(link.range.from)}
            scrollElement={editor?.view.dom ?? null}
            width={link.width}
            onLinkRecord={linkRecord}
            onLinkUrl={linkUrl}
            onRemove={removeLink}
            onClose={closeLink}
          />
        )}

        {(uploads > 0 || uploadError) && (
          <div className="border-t px-3 py-1.5 text-xs">
            {uploads > 0 && (
              <p role="status" className="text-muted-foreground">
                Uploading {uploads === 1 ? "image" : `${uploads} images`}...
              </p>
            )}
            {uploadError && (
              <p role="alert" className="text-destructive">
                {uploadError}
              </p>
            )}
          </div>
        )}
      </div>
    </EditorViewContext.Provider>
  );
}
