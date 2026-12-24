import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { ySyncPluginKey, type SyncPluginState } from "@tiptap/y-tiptap";

/**
 * Keeps what the author types without a pause as one step to undo, also while
 * others type.
 *
 * The binding remembers that a change from others isn't for this author's
 * history, and still did so when their caret moved next. It took that for a
 * change of the author's own that isn't for the history either, which ends
 * the step, so undo removed one letter at a time.
 */
export const UndoSteps = Extension.create({
  name: "undoSteps",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        state: {
          init: () => undefined,
          apply: (tr, _value, _before, state) => {
            const sync = ySyncPluginKey.getState(state) as
              SyncPluginState | undefined;
            if (sync && !tr.docChanged) sync.addToHistory = true;
            return undefined;
          },
        },
      }),
    ];
  },
});
