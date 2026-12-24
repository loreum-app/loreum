import { Extension } from "@tiptap/core";
import { Plugin, type EditorState } from "@tiptap/pm/state";
import {
  ySyncPluginKey,
  yUndoPluginKey,
  type ProsemirrorBinding,
  type SyncPluginOptions,
  type SyncPluginState,
  type UndoPluginState,
} from "@tiptap/y-tiptap";
import { keepOthersWords } from "./shared-undo.js";
import { writeShared } from "./shared-write.js";

/*
 * How an editor writes its author's changes into the shared document. The
 * binding pairs changed blocks by their position. When an author deleted from
 * one secret section into the next, it turned the element of the first into
 * the second, and words another author was typing in the first appeared to the
 * readers of the second. writeShared matches sections by id instead.
 */

const synced = new WeakSet<ProsemirrorBinding>();

const syncState = (state: EditorState) =>
  ySyncPluginKey.getState(state) as SyncPluginState | undefined;

function writeWithSharedWriter(binding: ProsemirrorBinding) {
  if (synced.has(binding)) return;
  synced.add(binding);
  const writeRest = binding._prosemirrorChanged.bind(binding);
  binding._prosemirrorChanged = (doc) => {
    const state =
      binding.prosemirrorView && syncState(binding.prosemirrorView.state);
    const paused =
      binding.invalidContentError !== null ||
      state?.snapshot != null ||
      state?.prevSnapshot != null;
    if (paused) return;
    binding.doc.transact(() => {
      writeShared(binding.type, doc, { meta: binding });
      // This finds nothing left to write. It keeps the binding's own state.
      writeRest(doc);
    }, ySyncPluginKey);
  };
  // The binding joins two neighbouring texts by copying one and deleting it,
  // which loses what another author types in it. They are read as one anyway.
  Object.assign(binding, { deferTextMerge: () => {} });
}

export const SharedEditing = Extension.create({
  name: "sharedEditing",

  onBeforeCreate() {
    const collaboration = this.editor.extensionManager.extensions.find(
      ({ name }) => name === "collaboration",
    );
    const options = collaboration?.options as
      { ySyncOptions?: SyncPluginOptions } | undefined;
    // Without it, the binding deletes every element that doesn't fit, for all
    // authors, before the server can repair it.
    if (options && !options.ySyncOptions?.onInvalidContent)
      throw new Error(
        "Collaboration needs ySyncOptions.onInvalidContent, or damaged content is deleted",
      );
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        state: {
          // The binding is made with the state, and joins texts when it first
          // shows the document, before the view of any later plugin is made.
          init(_, state) {
            const binding = syncState(state)?.binding;
            if (binding) writeWithSharedWriter(binding);
            const undo = yUndoPluginKey.getState(state) as
              UndoPluginState | undefined;
            if (undo) keepOthersWords(undo.undoManager);
          },
          apply: () => undefined,
        },
      }),
    ];
  },
});
