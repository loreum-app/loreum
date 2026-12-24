import { describe, expect, it } from "vitest";
import type { Editor, JSONContent } from "@tiptap/core";
import { serializeMarkdown } from "./markdown.js";
import { SECTION, makeSection } from "./secret-sections.js";
import { repairSharedDocument } from "./shared.js";
import { FIELD, find, join, read, schema, store, sync } from "./test-shared.js";

/* Undoing one author's change while another wrote in what the change made. */

/** The position just after `words`. */
function after(editor: Editor, words: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.isText && node.text!.includes(words))
      found = pos + node.text!.indexOf(words) + words.length;
  });
  if (found === -1) throw new Error(`"${words}" is not in the document`);
  return found;
}

const caretAfter = (editor: Editor, words: string) =>
  editor.commands.setTextSelection(after(editor, words));

interface Case {
  before: string;
  make: (editor: Editor) => void;
  /** Where the other author types "hello" in what was made. */
  place: (editor: Editor) => number;
  /** The text after the undo, with the other author's word. */
  undone: string;
}

const row = "| a | b |\n| - | - |\n| c | d |\n\nEnd";

const cases: Record<string, Case> = {
  "a paragraph": {
    before: "one two",
    make: (editor) => {
      caretAfter(editor, "one");
      editor.commands.enter();
    },
    place: (editor) => after(editor, " two"),
    undone: "one twohello",
  },
  "a list item": {
    before: "- one\n\nEnd",
    make: (editor) => {
      caretAfter(editor, "one");
      editor.commands.splitListItem("listItem");
    },
    place: (editor) => find(editor, "paragraph", 1) + 1,
    undone: "- one\n- hello\n\nEnd",
  },
  "a list": {
    before: "one\n\nEnd",
    make: (editor) => {
      caretAfter(editor, "one");
      editor.commands.toggleBulletList();
    },
    place: (editor) => after(editor, "one"),
    undone: "- hello\n\none\n\nEnd",
  },
  "a heading": {
    before: "one\n\nEnd",
    make: (editor) => {
      caretAfter(editor, "one");
      editor.commands.toggleHeading({ level: 3 });
    },
    place: (editor) => after(editor, "one"),
    undone: "### hello\n\none\n\nEnd",
  },
  "a quote": {
    before: "one\n\nEnd",
    make: (editor) => {
      caretAfter(editor, "one");
      editor.commands.toggleBlockquote();
    },
    place: (editor) => after(editor, "one"),
    undone: "> hello\n\none\n\nEnd",
  },
  "a code block": {
    before: "one\n\nEnd",
    make: (editor) => {
      caretAfter(editor, "one");
      editor.commands.toggleCodeBlock();
    },
    place: (editor) => after(editor, "one"),
    undone: "```\nhello\n```\n\none\n\nEnd",
  },
  "a table row": {
    before: row,
    make: (editor) => {
      caretAfter(editor, "d");
      editor.commands.addRowAfter();
    },
    place: (editor) => find(editor, "tableCell", 3) + 2,
    undone: "| a | b     |\n| - | ----- |\n| c | d     |\n|   | hello |\n\nEnd",
  },
  "a table column": {
    before: row,
    make: (editor) => {
      caretAfter(editor, "a");
      editor.commands.addColumnAfter();
    },
    place: (editor) => find(editor, "tableCell", 1) + 2,
    undone: "| a |       | b |\n| - | ----- | - |\n| c | hello | d |\n\nEnd",
  },
  "a secret section": {
    before: "one\n\nEnd",
    make: (editor) => {
      caretAfter(editor, "one");
      editor.view.dispatch(makeSection(editor.state)!);
    },
    place: (editor) => after(editor, "one"),
    undone: "<section>\n\none\n\nEnd",
  },
  "a table": {
    before: "one\n\nEnd",
    make: (editor) => {
      caretAfter(editor, "one");
      editor.commands.insertTable({ rows: 2, cols: 2 });
    },
    place: (editor) => find(editor, "tableCell", 1) + 2,
    undone: "one\n\n|   |       |\n| - | ----- |\n|   | hello |\n\nEnd",
  },
};

const undo = (editor: Editor) => {
  while (editor.commands.undo());
};
const redo = (editor: Editor) => {
  while (editor.commands.redo());
};

describe.each(Object.entries(cases))(
  "undoing %s that the author made",
  (_, { before, make, place, undone }) => {
    function made() {
      const { state } = store(before);
      const [one, two] = [join(state), join(state)];
      make(one.editor);
      sync(one.shared, two.shared);
      return [one, two] as const;
    }

    it("keeps the words that another author typed in it", () => {
      const [one, two] = made();
      two.editor.view.dispatch(
        two.editor.state.tr.insertText("hello", place(two.editor)),
      );
      sync(one.shared, two.shared);
      const together = one.editor.getJSON();
      undo(one.editor);
      sync(one.shared, two.shared);
      const fragment = two.shared.getXmlFragment(FIELD);
      expect(repairSharedDocument(fragment, schema).changed).toBe(false);
      const doc = read(two.shared);
      expect(
        serializeMarkdown(doc).replace(/^<!-- .* -->$/m, "<section>"),
      ).toBe(undone);
      const sections = (editor: JSONContent) =>
        editor.content!.filter(({ type }) => type === SECTION);
      expect(sections(doc.toJSON() as JSONContent)).toEqual(
        sections(together).map((made) => ({
          ...made,
          content: [
            { type: "paragraph", content: [{ type: "text", text: "hello" }] },
          ],
        })),
      );
      expect(two.editor.getJSON()).toEqual(one.editor.getJSON());

      redo(one.editor);
      expect(one.editor.getText()).toContain("hello");
      expect(one.editor.state.doc.childCount).toBe(together.content!.length);
    });

    it("removes it when nobody else typed in it", () => {
      const [one, two] = made();
      undo(one.editor);
      sync(one.shared, two.shared);
      expect(serializeMarkdown(read(two.shared)).replace(/ +\|/g, " |")).toBe(
        before,
      );
    });
  },
);
