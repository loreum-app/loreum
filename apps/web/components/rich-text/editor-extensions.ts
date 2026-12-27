import {
  Extension,
  InputRule,
  ReactNodeViewRenderer,
  type AnyExtension,
  type Editor,
  type Range,
} from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { Fragment, Slice, type Schema } from "@tiptap/pm/model";
import { Placeholder } from "@tiptap/extensions";
import Suggestion from "@tiptap/suggestion";
import {
  InlineImage,
  MissingSection,
  Reference,
  RichTextError,
  SECTION,
  SecretSection,
  parseMarkdown,
} from "@loreum/rich-text";
import { openReferenceAt } from "../references/record-search";
import {
  ImageView,
  MissingSectionView,
  ReferenceChip,
  SecretSectionView,
} from "./node-views";

/* What the editors add to the document model: menus, uploads, and views. */

export const referenceSuggestionKey = new PluginKey("referenceSuggestions");

/** Callbacks the editor's plugins call; refreshed every render. */
export interface EditorHooks {
  onSuggestion: (
    next: { range: Range; query: string; rect: DOMRect | null } | null,
  ) => void;
  onSuggestionKey: (event: KeyboardEvent) => boolean;
  openLink: () => void;
  pasteFiles: (event: ClipboardEvent) => boolean;
  dropFiles: (view: EditorView, event: DragEvent, moved: boolean) => boolean;
}

// ── Image upload placeholders ──

interface UploadAction {
  add?: { key: object; pos: number };
  remove?: { key: object };
}

export const uploadsKey = new PluginKey<DecorationSet>("imageUploads");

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

export function uploadPosition(editor: Editor, key: object): number | null {
  const found = uploadsKey
    .getState(editor.state)
    ?.find(undefined, undefined, (spec) => spec.upload === key);
  return found?.[0]?.from ?? null;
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

export function connectHooks(editor: Editor, hooks: EditorHooks) {
  editor.storage.componentBridge.hooks = hooks;
}

/**
 * An editor's extensions, made from those of its document model
 * (documentExtensions or sharedDocumentExtensions).
 */
export function editorExtensions(
  model: AnyExtension[],
  placeholder: string,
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
    ...model.map((extension) => views.get(extension) ?? extension),
    Placeholder.configure({ placeholder }),
    ComponentBridge,
    ImageUploads,
  ];
}
