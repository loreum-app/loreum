"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  EditorContent,
  Extension,
  InputRule,
  ReactNodeViewRenderer,
  getMarkRange,
  useEditor,
  type AnyExtension,
  type Editor,
  type Range,
} from "@tiptap/react";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { Fragment, Slice, type Schema } from "@tiptap/pm/model";
import { Placeholder } from "@tiptap/extensions";
import Suggestion, { exitSuggestion } from "@tiptap/suggestion";
import { referenceKey, splitTarget } from "@loreum/references";
import {
  InlineImage,
  MissingSection,
  Reference,
  RichTextError,
  SECTION,
  SecretSection,
  deleteAcrossSections,
  documentExtensions,
  loadMarkdown,
  markerIds,
  onOneSide,
  parseMarkdown,
  sectionsInText,
  serializeMarkdown,
  serializeSections,
  type DraftSection,
  type MarkdownSnapshot,
} from "@loreum/rich-text";
import { cn } from "@/lib/utils";
import { openReferenceAt } from "../references/record-search";
import { RecordPicker, useRecordPicker } from "../references/record-picker";
import { CaretPanel, caretPanelWidth } from "./caret-panel";
import {
  useRichTextImages,
  type RichTextImages,
} from "../references/image-context";
import { imageSource } from "../references/image-source";
import { ReferenceSourceTextarea } from "../references/reference-source-textarea";
import { useOffersSecretSections } from "@/lib/project-context";
import {
  EditorViewContext,
  ImageView,
  MissingSectionView,
  ReferenceChip,
  SecretSectionView,
} from "./node-views";
import { LinkPanel, type LinkKind, type LinkPanelStart } from "./link-panel";
import { Toolbar } from "./toolbar";
import "../markdown.css";
import "./rich-text.css";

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

const referenceSuggestionKey = new PluginKey("referenceSuggestions");

/** Callbacks the editor's plugins call; refreshed every render. */
interface EditorHooks {
  onSuggestion: (
    next: { range: Range; query: string; rect: DOMRect | null } | null,
  ) => void;
  onSuggestionKey: (event: KeyboardEvent) => boolean;
  openLink: () => void;
  emit: (editor: Editor) => void;
  pasteFiles: (event: ClipboardEvent) => boolean;
  dropFiles: (view: EditorView, event: DragEvent, moved: boolean) => boolean;
}

// ── Image upload placeholders ──

interface UploadAction {
  add?: { key: object; pos: number };
  remove?: { key: object };
}

const uploadsKey = new PluginKey<DecorationSet>("imageUploads");

/**
 * Marks where each pending upload will go. The marker moves with edits made
 * while the file uploads, so the image lands where it was dropped or pasted.
 */
const ImageUploads = Extension.create({
  name: "imageUploads",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: uploadsKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            let next = set.map(tr.mapping, tr.doc);
            const action = tr.getMeta(uploadsKey) as UploadAction | undefined;
            if (action?.add) {
              const marker = document.createElement("span");
              marker.className = "rich-text-uploading";
              marker.textContent = "Uploading image...";
              next = next.add(tr.doc, [
                Decoration.widget(action.add.pos, marker, {
                  upload: action.add.key,
                }),
              ]);
            }
            if (action?.remove) {
              const key = action.remove.key;
              next = next.remove(
                next.find(undefined, undefined, (spec) => spec.upload === key),
              );
            }
            return next;
          },
        },
        props: {
          decorations(state) {
            return uploadsKey.getState(state);
          },
        },
      }),
    ];
  },
});

function uploadPosition(editor: Editor, key: object): number | null {
  const found = uploadsKey
    .getState(editor.state)
    ?.find(undefined, undefined, (spec) => spec.upload === key);
  return found?.[0]?.from ?? null;
}

function imageFiles(files: FileList | null | undefined): File[] {
  return Array.from(files ?? []).filter((f) => f.type.startsWith("image/"));
}

// ── Extensions ──

function plainSlice(schema: Schema, text: string): Slice {
  const paragraphs = text
    .split(/\r?\n/)
    .map((line) =>
      schema.nodes.paragraph!.create(null, line ? schema.text(line) : null),
    );
  return new Slice(Fragment.from(paragraphs), 1, 1);
}

/** Pasted plain text is Markdown: it keeps its formatting and references. */
function markdownSlice(schema: Schema, text: string, plain: boolean): Slice {
  if (plain) return plainSlice(schema, text);
  // A marker pasted as text stands for no section here.
  const sections = schema.nodes[SECTION] ? [] : null;
  try {
    return Slice.maxOpen(parseMarkdown(schema, text, sections).doc.content);
  } catch (error) {
    if (error instanceof RichTextError) return plainSlice(schema, text);
    throw error;
  }
}

const NO_HOOKS: EditorHooks = {
  onSuggestion: () => {},
  onSuggestionKey: () => false,
  openLink: () => {},
  emit: () => {},
  pasteFiles: () => false,
  dropFiles: () => false,
};

declare module "@tiptap/core" {
  interface Storage {
    componentBridge: { hooks: EditorHooks };
  }
}

/**
 * Connects the editor's plugins to the React component that renders it: the
 * component installs fresh callbacks after every render with connectHooks.
 */
const ComponentBridge = Extension.create<object, { hooks: EditorHooks }>({
  name: "componentBridge",

  addStorage() {
    return { hooks: NO_HOOKS };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-k": () => {
        this.storage.hooks.openLink();
        return true;
      },
    };
  },

  addInputRules() {
    return [
      // Typing [shown text](https://example.com) makes a link.
      new InputRule({
        find: /(?<![![])\[([^[\]\n]+)\]\(([^()\s]+)\)$/,
        handler: ({ state, range, match }) => {
          const link = state.schema.marks.link!.create({ href: match[2] });
          const marks = link.addToSet(state.doc.resolve(range.from).marks());
          state.tr.replaceWith(
            range.from,
            range.to,
            state.schema.text(match[1]!, marks),
          );
          state.tr.removeStoredMark(state.schema.marks.link!);
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        props: {
          clipboardTextParser: (text, _context, plain, view) =>
            markdownSlice(view.state.schema, text, plain),
          handlePaste: (_view, event) => storage.hooks.pasteFiles(event),
          handleDrop: (view, event, _slice, moved) =>
            storage.hooks.dropFiles(view, event, moved),
        },
      }),
      Suggestion({
        editor: this.editor,
        pluginKey: referenceSuggestionKey,
        char: "[[",
        // An open "[[" before the caret, by the same rule as the Markdown view.
        findSuggestionMatch: ({ $position }) => {
          const before = $position.nodeBefore;
          if (!before?.isText || !before.text) return null;
          const open = openReferenceAt(before.text, before.text.length);
          if (!open) return null;
          const from = $position.pos - before.text.length + open.start;
          return {
            range: { from, to: $position.pos },
            query: open.typed,
            text: `[[${open.typed}`,
          };
        },
        render: () => ({
          onStart: (props) =>
            storage.hooks.onSuggestion({
              range: props.range,
              query: props.query,
              rect: props.clientRect?.() ?? null,
            }),
          onUpdate: (props) =>
            storage.hooks.onSuggestion({
              range: props.range,
              query: props.query,
              rect: props.clientRect?.() ?? null,
            }),
          onExit: () => storage.hooks.onSuggestion(null),
          onKeyDown: ({ event }) => storage.hooks.onSuggestionKey(event),
        }),
      }),
    ];
  },
});

function connectHooks(editor: Editor, hooks: EditorHooks) {
  editor.storage.componentBridge.hooks = hooks;
}

function editorExtensions(
  placeholder: string,
  sections: boolean,
): AnyExtension[] {
  const ReferenceWithChip = Reference.extend({
    addNodeView() {
      return ReactNodeViewRenderer(ReferenceChip, { as: "span" });
    },
  });
  const ImageWithCaption = InlineImage.extend({
    addNodeView() {
      return ReactNodeViewRenderer(ImageView, { as: "span" });
    },
  });
  const views = new Map<AnyExtension, AnyExtension>([
    [Reference, ReferenceWithChip],
    [InlineImage, ImageWithCaption],
    [
      SecretSection,
      SecretSection.extend({
        addNodeView: () => ReactNodeViewRenderer(SecretSectionView),
      }),
    ],
    [
      MissingSection,
      MissingSection.extend({
        addNodeView: () => ReactNodeViewRenderer(MissingSectionView),
      }),
    ],
  ]);

  return [
    ...documentExtensions({ sections }).map(
      (extension) => views.get(extension) ?? extension,
    ),
    Placeholder.configure({ placeholder }),
    ComponentBridge,
    ImageUploads,
  ];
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

// ── The editor ──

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
  hideToolbar = false,
  onUploadImage: onUploadImageProp,
  resolveImageSrc: resolveImageSrcProp,
}: RichTextEditorProps) {
  const images = useRichTextImages();
  const onUploadImage = onUploadImageProp ?? images.onUploadImage;
  const resolveImageSrc = resolveImageSrcProp ?? images.resolveImageSrc;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const suggestionPanelRef = useRef<HTMLDivElement>(null);
  // The snapshot the editor was loaded from, and the Markdown it last reported.
  const snapshotRef = useRef<MarkdownSnapshot | null>(null);
  const reportedRef = useRef<string | null>(null);
  const sectioned = sections !== null;
  const offersSections = useOffersSecretSections() && sectioned;

  const [mode, setMode] = useState<"rich" | "source">("rich");
  // The text can't be shown with formatting, only as Markdown.
  const [tooComplex, setTooComplex] = useState(false);
  // The value from which a change was made that can't be written as Markdown.
  const [unsavedFrom, setUnsavedFrom] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<SuggestionState | null>(null);
  const [link, setLink] = useState<LinkState | null>(null);
  const [uploads, setUploads] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [extensions] = useState(() =>
    editorExtensions(placeholder ?? "", sectioned),
  );

  const editor = useEditor({
    immediatelyRender: false,
    autofocus: autoFocus ? "end" : false,
    extensions,
    editorProps: {
      attributes: {
        class: "markdown-content rich-text-content",
        role: "textbox",
        "aria-multiline": "true",
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
      },
    },
    onUpdate: ({ editor }) => editor.storage.componentBridge.hooks.emit(editor),
  });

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
      emit: (current) => {
        const snapshot = snapshotRef.current;
        if (reportedRef.current === null || !snapshot) return;
        const { doc } = current.state;
        let markdown: string;
        let written: DraftSection[] | null;
        try {
          markdown = serializeMarkdown(doc, snapshot);
          written = sectioned
            ? serializeSections(doc, markdown, snapshot)
            : null;
        } catch (error) {
          if (!(error instanceof RichTextError)) throw error;
          setUnsavedFrom(reportedRef.current);
          return;
        }
        setUnsavedFrom(null);
        const report = reportKey(markdown, written);
        if (report === reportedRef.current) return;
        reportedRef.current = report;
        onValueChange(markdown, written ?? []);
      },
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
    // Leaving source mode reloads the editor from the edited text.
    if (mode === "source") reportedRef.current = null;
    else setTooComplex(false);
    setMode(mode === "rich" ? "source" : "rich");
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
        {mode === "source" && tooComplex && (
          <p role="status" className="px-3 pt-2 text-xs text-muted-foreground">
            This text is too complex to show with formatting. You can edit it
            here as Markdown.
          </p>
        )}
        {mode === "source" && sectioned && markerIds(value).length > 0 && (
          <p className="px-3 pt-2 text-xs text-muted-foreground">
            Each line that starts with <code>&lt;!-- loreum:section</code> holds
            the place of a secret section. Deleting the line deletes the
            section.{" "}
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
