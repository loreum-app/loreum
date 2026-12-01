"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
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
import Suggestion from "@tiptap/suggestion";
import { referenceKey, splitTarget } from "@loreum/references";
import { cn } from "@/lib/utils";
import {
  kindLabel,
  openReferenceAt,
  referenceTargetFor,
  useRecordSearch,
  type SearchHit,
} from "../references/record-search";
import {
  useRichTextImages,
  type RichTextImages,
} from "../references/image-context";
import { imageSource } from "../references/image-source";
import { ReferenceSourceTextarea } from "../references/reference-source-textarea";
import { InlineImage, Reference, documentExtensions } from "./schema";
import {
  loadMarkdown,
  parseMarkdown,
  serializeMarkdown,
  type MarkdownSnapshot,
} from "./markdown";
import { EditorViewContext, ImageView, ReferenceChip } from "./node-views";
import { LinkPanel, type LinkKind, type LinkPanelStart } from "./link-panel";
import { Toolbar } from "./toolbar";
import "../markdown.css";
import "./rich-text.css";

export interface RichTextEditorProps extends RichTextImages {
  projectSlug: string;
  /** Markdown with [[references]]. */
  value: string;
  /** Called with new Markdown after each edit; never called for an unchanged document. */
  onValueChange: (value: string) => void;
  placeholder?: string;
  /** Minimum height in lines of text. */
  rows?: number;
  /** Lets a <label htmlFor> name the editor. */
  id?: string;
  "aria-label"?: string;
  className?: string;
  autoFocus?: boolean;
}

interface SuggestionState {
  range: Range;
  query: string;
  position: { top: number; left: number };
}

interface LinkState {
  start: LinkPanelStart;
  range: Range;
  position: { top: number; left: number };
}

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

/** Pasted plain text is Markdown: it keeps its formatting and references. */
function markdownSlice(schema: Schema, text: string, plain: boolean): Slice {
  if (plain) {
    const paragraphs = text
      .split(/\r?\n/)
      .map((line) =>
        schema.nodes.paragraph!.create(null, line ? schema.text(line) : null),
      );
    return new Slice(Fragment.from(paragraphs), 1, 1);
  }
  return Slice.maxOpen(parseMarkdown(schema, text).doc.content);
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
        pluginKey: new PluginKey("referenceSuggestions"),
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

function editorExtensions(placeholder: string): AnyExtension[] {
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

  return [
    ...documentExtensions().map((extension) =>
      extension === Reference
        ? ReferenceWithChip
        : extension === InlineImage
          ? ImageWithCaption
          : extension,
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

  const text = state.doc.textBetween(selection.from, selection.to, " ");
  const looksLikeUrl = /^(https?:\/\/|www\.)\S+$/i.test(text.trim());
  return {
    range: { from: selection.from, to: selection.to },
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

/**
 * A rich text editor for Markdown with [[references]]. It reads and writes
 * Markdown: `value` is Markdown and `onValueChange` receives Markdown, with
 * unchanged parts written exactly as they were. A "Markdown" toggle shows the
 * source text.
 */
export function RichTextEditor({
  projectSlug,
  value,
  onValueChange,
  placeholder,
  rows = 4,
  id,
  "aria-label": ariaLabel,
  className,
  autoFocus,
  onUploadImage: onUploadImageProp,
  resolveImageSrc: resolveImageSrcProp,
}: RichTextEditorProps) {
  const images = useRichTextImages();
  const onUploadImage = onUploadImageProp ?? images.onUploadImage;
  const resolveImageSrc = resolveImageSrcProp ?? images.resolveImageSrc;

  const wrapperRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const suggestionListId = useId();
  // The snapshot the editor was loaded from, and the Markdown it last reported.
  const snapshotRef = useRef<MarkdownSnapshot | null>(null);
  const reportedRef = useRef<string | null>(null);

  const [mode, setMode] = useState<"rich" | "source">("rich");
  const [suggestion, setSuggestion] = useState<SuggestionState | null>(null);
  const [link, setLink] = useState<LinkState | null>(null);
  const [uploads, setUploads] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [extensions] = useState(() => editorExtensions(placeholder ?? ""));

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

  const { hits, settled } = useRecordSearch(
    projectSlug,
    suggestion?.query ?? "",
  );
  const [highlight, setHighlight] = useState<{
    hits: SearchHit[];
    index: number;
  }>({ hits, index: 0 });
  const active = highlight.hits === hits ? highlight.index : 0;
  const suggestionsOpen = Boolean(suggestion) && hits.length > 0;

  // Loads `value` whenever it differs from what the editor last reported:
  // on first render, after a reset by the page, and on leaving source mode.
  useEffect(() => {
    if (!editor || mode !== "rich" || value === reportedRef.current) return;
    snapshotRef.current = loadMarkdown(editor, value);
    reportedRef.current = value;
  }, [editor, value, mode]);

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
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    dom.setAttribute("aria-autocomplete", "list");
    dom.setAttribute("aria-expanded", String(suggestionsOpen));
    if (suggestionsOpen) {
      dom.setAttribute("aria-controls", suggestionListId);
      dom.setAttribute(
        "aria-activedescendant",
        `${suggestionListId}-${active}`,
      );
    } else {
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-activedescendant");
    }
  }, [editor, suggestionsOpen, suggestionListId, active]);

  const positionBelow = (rect: DOMRect | null, width = 0) => {
    const box = wrapperRef.current?.getBoundingClientRect();
    if (!box || !rect) return { top: box?.height ?? 0, left: 0 };
    const left = Math.max(0, Math.min(rect.left - box.left, box.width - width));
    return { top: rect.bottom - box.top + 4, left };
  };

  const chooseSuggestion = (hit: SearchHit) => {
    if (!editor || !suggestion) return;
    insertReference(
      editor,
      suggestion.range,
      referenceTargetFor(hit, suggestion.query, hits),
      null,
    );
  };

  const openLink = (kind?: LinkKind) => {
    if (!editor || mode !== "rich") return;
    const { start, range } = linkStartFor(editor, kind);
    const coords = editor.view.coordsAtPos(range.from);
    setSuggestion(null);
    setLink({
      start,
      range,
      position: positionBelow(
        new DOMRect(coords.left, coords.top, 0, coords.bottom - coords.top),
        320,
      ),
    });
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
      if (at === null && !tr.selection.empty) tr = tr.deleteSelection();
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
      onSuggestion: (next) =>
        setSuggestion(
          next && {
            range: next.range,
            query: next.query,
            position: positionBelow(next.rect, 256),
          },
        ),
      onSuggestionKey: (event) => {
        if (!suggestionsOpen) return false;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const step = event.key === "ArrowDown" ? 1 : -1;
          setHighlight({
            hits,
            index: (active + step + hits.length) % hits.length,
          });
          return true;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          const hit = hits[active];
          if (hit) chooseSuggestion(hit);
          return true;
        }
        return false;
      },
      openLink: () => openLink(),
      emit: (current) => {
        if (reportedRef.current === null) return;
        const markdown = serializeMarkdown(
          current.state.doc,
          snapshotRef.current,
        );
        if (markdown === reportedRef.current) return;
        reportedRef.current = markdown;
        onValueChange(markdown);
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
          "rich-text-editor relative flex min-w-0 flex-col rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
          className,
        )}
        style={{ "--rich-text-rows": rows } as React.CSSProperties}
      >
        <Toolbar
          editor={editor}
          mode={mode}
          onToggleMode={toggleMode}
          onLink={() => openLink()}
          onReference={() => openLink("record")}
          onImage={
            onUploadImage ? () => fileInputRef.current?.click() : undefined
          }
        />

        <EditorContent
          editor={editor}
          className={cn(
            "flex min-h-0 flex-1 flex-col",
            mode !== "rich" && "hidden",
          )}
        />
        {mode === "source" && (
          <ReferenceSourceTextarea
            projectSlug={projectSlug}
            id={id}
            aria-label={ariaLabel}
            value={value}
            onValueChange={onValueChange}
            rows={Math.max(rows, 3)}
            placeholder={placeholder}
            autoFocus
            className="min-h-0 flex-1 rounded-t-none border-0 font-mono text-sm focus-visible:ring-0 dark:bg-transparent"
          />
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

        {suggestion && suggestionsOpen && (
          <ul
            id={suggestionListId}
            role="listbox"
            aria-label="Link to"
            className="absolute z-50 max-h-64 w-64 max-w-[calc(100%-1rem)] overflow-auto rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-lg"
            style={{
              top: suggestion.position.top,
              left: suggestion.position.left,
            }}
          >
            {hits.map((hit, i) => (
              <li
                key={`${hit.kind}:${hit.id}`}
                id={`${suggestionListId}-${i}`}
                role="option"
                aria-label={`${hit.name}, ${kindLabel(hit)}`}
                aria-selected={i === active}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-1.5 ${
                  i === active ? "bg-muted" : ""
                }`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  chooseSuggestion(hit);
                }}
                onMouseEnter={() => setHighlight({ hits, index: i })}
              >
                <span className="truncate">{hit.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {kindLabel(hit)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {suggestion &&
          !suggestionsOpen &&
          settled &&
          suggestion.query.trim() && (
            <p
              className="absolute z-50 rounded-lg border bg-popover px-3 py-2 text-xs text-muted-foreground shadow-lg"
              style={{
                top: suggestion.position.top,
                left: suggestion.position.left,
              }}
            >
              Nothing in this world matches. Finish with ]] to link it anyway.
            </p>
          )}

        {link && (
          <LinkPanel
            projectSlug={projectSlug}
            start={link.start}
            position={link.position}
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
