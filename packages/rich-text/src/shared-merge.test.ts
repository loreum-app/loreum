import { describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import * as Y from "yjs";
import { parseMarkdown } from "./markdown.js";
import { sectionMarker, type DraftSection } from "./section-markers.js";
import { SECTION, makeSection } from "./secret-sections.js";
import { outsideWriteUpdate, repairSharedDocument } from "./shared.js";
import { FEAST, FEAST_LINE, VIAL, section } from "./test-samples.js";
import {
  FIELD,
  closeEditors,
  find,
  join,
  load,
  openEditor,
  randomNumbers,
  read,
  repeatClients,
  save,
  schema,
  store,
  sync,
} from "./test-shared.js";

/*
 * Authors edit a shared document while something else, such as an assistant or
 * a rename, writes the stored text.
 */

const VIAL_LINE = sectionMarker(VIAL);

const fragmentOf = (shared: Y.Doc) => shared.getXmlFragment(FIELD);

/** What a server merges when the stored text became `text`. */
const outsideWrite = (
  state: Uint8Array,
  text: string,
  sections: DraftSection[] = [],
  live?: Uint8Array,
): Uint8Array =>
  outsideWriteUpdate(
    state,
    FIELD,
    parseMarkdown(schema, text, sections).doc,
    live,
  );

/** The position just after the first occurrence of `words`. */
function after(editor: Editor, words: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.isText && node.text!.includes(words))
      found = pos + node.text!.indexOf(words) + words.length;
  });
  if (found === -1) throw new Error(`"${words}" is not in the document`);
  return found;
}

const type = (editor: Editor, at: string, words: string) =>
  editor.view.dispatch(editor.state.tr.insertText(words, after(editor, at)));

/**
 * What is saved after an author typed `typed` right after `at`, while the
 * stored text was changed from `before` to `after`.
 */
function typeDuring(
  before: string,
  changed: string,
  at: string,
  typed: string,
  sections: { before: DraftSection[]; changed: DraftSection[] } = {
    before: [],
    changed: [],
  },
) {
  const { snapshot, state } = store(before, sections.before);
  const { editor, shared } = join(state);
  const update = outsideWrite(state, changed, sections.changed);
  type(editor, at, typed);
  Y.applyUpdate(shared, update);
  return save(shared, snapshot);
}

describe("an outside write while an author is typing", () => {
  it("keeps the words in Beta when New is added before it and Gamma changes", () => {
    expect(
      typeDuring(
        "Alpha\n\nBeta\n\nGamma",
        "Alpha\n\nNew\n\nBeta\n\nGamma!",
        "Beta",
        " hello",
      ).text,
    ).toBe("Alpha\n\nNew\n\nBeta hello\n\nGamma!");
  });

  it("never shows words typed in removed section A in section B, which changes", () => {
    const { text, sections } = typeDuring(
      `${FEAST_LINE}\n\n${VIAL_LINE}`,
      VIAL_LINE,
      "The duke",
      " hello",
      {
        before: [section(FEAST, "The duke"), section(VIAL, "The vial")],
        changed: [section(VIAL, "Another vial")],
      },
    );
    expect(text).toBe(VIAL_LINE);
    expect(sections).toEqual([section(VIAL, "Another vial")]);
  });

  it("keeps words typed in section B when section A before it is removed and B changes", () => {
    const { sections } = typeDuring(
      `${FEAST_LINE}\n\n${VIAL_LINE}`,
      VIAL_LINE,
      "The vial",
      " hello",
      {
        before: [section(FEAST, "The duke"), section(VIAL, "The vial")],
        changed: [section(VIAL, "The vial\n\nMore")],
      },
    );
    expect(sections).toEqual([section(VIAL, "The vial hello\n\nMore")]);
  });

  it("keeps words typed in a section apart from text that takes its place", () => {
    const { text } = typeDuring(
      FEAST_LINE,
      "The duke did it",
      "duke",
      " hello",
      {
        before: [section(FEAST, "The duke")],
        changed: [],
      },
    );
    expect(text).toBe("The duke did it");
  });

  it.each([
    [
      "a list item",
      "- one\n- two\n- three",
      "- new\n- one\n- two\n- three!",
      "- new\n- one\n- two hello\n- three!",
    ],
    [
      "a nested list item",
      "- a\n  - one\n  - two\n  - three",
      "- a\n  - new\n  - one\n  - two\n  - three!",
      "- a\n  - new\n  - one\n  - two hello\n  - three!",
    ],
    [
      "a quote",
      "> one\n>\n> two\n>\n> three",
      "> one\n>\n> new\n>\n> two\n>\n> three!",
      "> one\n>\n> new\n>\n> two hello\n>\n> three!",
    ],
    [
      "a table row",
      "| a |\n| - |\n| one |\n| two |\n| three |",
      "| a |\n| - |\n| new |\n| one |\n| two |\n| three! |",
      "| a         |\n| --------- |\n| new       |\n| one       |\n| two hello |\n| three!    |",
    ],
    [
      "a table with a new column",
      "| one | two | three |\n| - | - | - |",
      "| new | one | two | three! |\n| - | - | - | - |",
      "| new | one | two hello | three! |\n| --- | --- | --------- | ------ |",
    ],
  ])("keeps words where they were typed in %s", (_, before, changed, saved) => {
    expect(typeDuring(before, changed, "two", " hello").text).toBe(saved);
  });

  it("keeps words typed in the middle of a paragraph that changes at both ends", () => {
    expect(
      typeDuring(
        "Kael rode north with the old duke",
        "Ilsa rode north with the young duke",
        "north",
        " slowly",
      ).text,
    ).toBe("Ilsa rode north slowly with the young duke");
  });

  it("keeps words typed after a reference that becomes plain text", () => {
    expect(
      typeDuring("See [[Kael]] now.", "See Kael now.", " now", " or then").text,
    ).toBe("See Kael now or then.");
  });

  it("keeps words typed beside a reference that is renamed", () => {
    expect(
      typeDuring(
        "[[Kael]] and **[[Kael]]** ride.",
        "[[Kael Vane]] and **[[Kael Vane]]** ride.",
        "ride",
        " on",
      ).text,
    ).toBe("[[Kael Vane]] and **[[Kael Vane]]** ride on.");
  });

  it("keeps an emoji whole when it is replaced by one with the same first half", () => {
    expect(typeDuring("a 😀 b", "a 😁 b", "b", "!").text).toBe("a 😁 b!");
  });

  it("keeps words typed in a new, empty line", () => {
    const { snapshot, state } = store("One\n\nTwo");
    const { editor, shared } = join(state);
    editor.commands.insertContentAt(after(editor, "One") + 1, {
      type: "paragraph",
    });
    const saved = Y.encodeStateAsUpdate(shared);
    const update = outsideWrite(saved, "One\n\nTwo\n\nThree");
    editor.commands.insertContentAt(after(editor, "One") + 2, "hello");
    Y.applyUpdate(shared, update);
    expect(save(shared, snapshot).text).toBe("One\n\nhello\n\nTwo\n\nThree");
  });

  it.each([
    ["another paragraph", "One\n\nTwo!", "One\\\nmore\n\nTwo!"],
    ["the same paragraph", "Not one\n\nTwo", "Not one\\\nmore\n\nTwo"],
    ["the blocks around it", "New\n\nOne\n\nTwo", "New\n\nOne\\\nmore\n\nTwo"],
  ])(
    "keeps a line break that an author just made at the end of a line, when it changes %s",
    (_, changed, saved) => {
      const { snapshot, state } = store("One\n\nTwo");
      const { editor, shared } = join(state);
      editor.commands.setTextSelection(after(editor, "One"));
      editor.commands.setHardBreak();
      const update = outsideWrite(Y.encodeStateAsUpdate(shared), changed);
      Y.applyUpdate(shared, update);
      editor.commands.insertContent("more");
      expect(save(shared, snapshot).text).toBe(saved);
    },
  );

  it.each([
    ["changes an earlier word", "Teh old", "The old", "The old bell"],
    ["changes the last word", "The odl", "The old", "The old bell"],
    [
      "changes a word before a reference",
      "Ta [[Harbor]]",
      "At [[Harbor]]",
      "At [[Harbor]] bell",
    ],
  ])(
    "keeps the space that an author just typed at the end of a line, when it %s there",
    (_, line, changed, saved) => {
      const { snapshot, state } = store(line);
      const { editor, shared } = join(state);
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(" ");
      const update = outsideWrite(Y.encodeStateAsUpdate(shared), changed);
      Y.applyUpdate(shared, update);
      expect(save(shared, snapshot).text).toBe(changed);
      editor.commands.insertContent("bell");
      expect(save(shared, snapshot).text).toBe(saved);
    },
  );

  it("removes the space at the end of a line of code, which its text can hold", () => {
    const { snapshot, state } = store("```\none \n```");
    const { shared } = join(state);
    Y.applyUpdate(shared, outsideWrite(state, "```\ntwo\n```"));
    expect(save(shared, snapshot).text).toBe("```\ntwo\n```");
  });

  it("adds no second space when the text that is written has one", () => {
    const { state } = store("one&#x20;");
    const { editor, shared } = join(state);
    Y.applyUpdate(shared, outsideWrite(state, "two&#x20;"));
    expect(editor.state.doc.textContent).toBe("two ");
  });

  it.each([
    ["a table cell", "| one two |\n| - |\n\nEnd", "| one two |\n| - |\n\nEnd!"],
    ["a small heading", "### one two\n\nEnd", "### one two\n\nEnd!"],
  ])(
    "keeps a line break in %s, which is saved as a space",
    (_, before, changed) => {
      const { state } = store(before);
      const { editor, shared } = join(state);
      const at = after(editor, "one");
      editor.commands.insertContentAt(
        { from: at, to: at + 1 },
        { type: "hardBreak" },
      );
      const update = outsideWrite(Y.encodeStateAsUpdate(shared), changed);
      Y.applyUpdate(shared, update);
      expect(find(editor, "hardBreak")).toBe(at);
      expect(editor.state.doc.textContent).toBe("onetwoEnd!");
    },
  );

  const LONG = "one two three four five six seven eight nine ten";

  it.each([
    ["near the start", "two", "nine"],
    ["near the end", "nine", "two"],
  ])(
    "keeps words in place when a reference is added elsewhere in the line, %s",
    (_, linked, typedAt) => {
      const changed = LONG.replace(linked, `[[${linked}]]`);
      const { text } = typeDuring(LONG, changed, typedAt, " hello");
      expect(text).toBe(changed.replace(typedAt, `${typedAt} hello`));
    },
  );

  it("keeps words that were not saved yet in place, wherever a reference is added", () => {
    const words = LONG.split(" ");
    for (const linked of words)
      for (const typedAt of words.filter((word) => word !== linked)) {
        const { snapshot, state } = store(LONG);
        const { editor, shared } = join(state);
        type(editor, typedAt, " hello");
        const changed = LONG.replace(linked, `[[${linked}]]`);
        const live = Y.encodeStateAsUpdate(shared);
        Y.applyUpdate(shared, outsideWrite(state, changed, [], live));
        expect(save(shared, snapshot).text).toBe(
          changed.replace(typedAt, `${typedAt} hello`),
        );
        closeEditors();
      }
  }, 60_000);

  it("doesn't bring back words that were deleted but not saved yet", () => {
    const { snapshot, state } = store(LONG);
    const { editor, shared } = join(state);
    const end = after(editor, "ten");
    editor.commands.deleteRange({ from: end - " ten".length, to: end });
    const live = Y.encodeStateAsUpdate(shared);
    const changed = LONG.replace("eight", "[[eight]]");
    Y.applyUpdate(shared, outsideWrite(state, changed, [], live));
    expect(save(shared, snapshot).text).toBe(changed.replace(" ten", ""));
  });

  it("keeps every word typed on both sides of a new reference before it was saved", () => {
    const { snapshot, state } = store(LONG);
    const { editor, shared } = join(state);
    type(editor, "two", " hello");
    type(editor, "nine", " there");
    const live = Y.encodeStateAsUpdate(shared);
    const changed = LONG.replace("five", "[[five]]");
    Y.applyUpdate(shared, outsideWrite(state, changed, [], live));
    const words = save(shared, snapshot).text.split(" ").sort();
    expect(words).toEqual([...changed.split(" "), "hello", "there"].sort());
  });

  it("adds an outside change once when two servers write it from one state", () => {
    const { snapshot, state } = store("One\n\nTwo");
    const { editor, shared } = join(state);
    type(editor, "Two", " hello");
    for (let server = 0; server < 2; server++)
      Y.applyUpdate(shared, outsideWrite(state, "One\n\nNew\n\nTwo"));
    expect(save(shared, snapshot).text).toBe("One\n\nNew\n\nTwo hello");
  });

  it("changes nothing in the shared document when the text is the same", () => {
    const { state } = store("- a\n- [[b]]\n\n**c** d");
    expect(outsideWrite(state, "- a\n- [[b]]\n\n**c** d")).toEqual(
      Y.encodeStateAsUpdate(load(state), Y.encodeStateVector(load(state))),
    );
  });
});

/** Takes the editor off the page and puts it back. */
function remount(editor: Editor) {
  const element = editor.view.dom.parentElement!;
  editor.unmount();
  editor.mount(element);
}

describe("two authors who edit at the same moment", () => {
  it.each([
    ["", () => {}],
    [" in an editor that was taken off the page and put back", remount],
  ])(
    "never puts words typed in a section into the next, when the other deletes from one into the other%s",
    (_, prepare) => {
      const { snapshot, state } = store(`${FEAST_LINE}\n\n${VIAL_LINE}`, [
        section(FEAST, "The duke"),
        section(VIAL, "The vial"),
      ]);
      const [one, two] = [join(state), join(state)];
      const { editor } = one;
      prepare(editor);
      type(two.editor, "The duke", " hello");
      editor.view.dispatch(
        editor.state.tr.setSelection(
          TextSelection.create(
            editor.state.doc,
            after(editor, "The duke") - "The duke".length,
            after(editor, "The vial") - "vial".length,
          ),
        ),
      );
      pressBackspace(editor);
      sync(one.shared, two.shared);
      expect(save(one.shared, snapshot)).toEqual({
        text: VIAL_LINE,
        sections: [section(VIAL, "vial")],
      });
      expect(two.editor.getJSON()).toEqual(one.editor.getJSON());
    },
  );

  it("undoes an author's own change alone after the editor was put back", () => {
    const { snapshot, state } = store("One\n\nTwo");
    const [one, two] = [join(state), join(state)];
    remount(one.editor);
    one.editor.commands.setTextSelection(after(one.editor, "Two"));
    one.editor.commands.toggleHeading({ level: 2 });
    sync(one.shared, two.shared);
    type(two.editor, "Two", "hello");
    sync(one.shared, two.shared);
    one.editor.commands.undo();
    expect(save(one.shared, snapshot).text).toBe("One\n\n## hello\n\nTwo");
  });

  it("changes nothing in the shared document when a block and its copy are left alone", () => {
    const { state } = store("- a\n\nEnd");
    const [{ editor, shared }] = [join(state)];
    // Dragging with Ctrl held inserts the same object again.
    const list = editor.state.doc.child(0);
    editor.view.dispatch(editor.state.tr.insert(0, list));
    const { doc } = editor.state;
    expect(doc.child(0)).toBe(doc.child(1));
    const before = Y.encodeStateVector(shared);
    const updates: Uint8Array[] = [];
    shared.on("update", (update: Uint8Array) => updates.push(update));
    for (let i = 0; i < 3; i++)
      editor.view.dispatch(editor.state.tr.setMeta("nothing", true));
    expect(updates).toEqual([]);
    type(editor, "End", "!");
    expect(Y.encodeStateVector(shared)).not.toEqual(before);
    expect(updates).toHaveLength(1);
    expect(Y.decodeUpdate(updates[0]!)).toMatchObject({
      structs: [{ content: { str: "!" } }],
      ds: { clients: new Map() },
    });
  });

  it("writes the line once when both add a reference, one near each end", () => {
    const { snapshot, state } = store("one two three four five six");
    const [one, two] = [join(state), join(state)];
    const add = (editor: Editor, at: string, target: string) =>
      editor.commands.insertContentAt(after(editor, at), {
        type: "reference",
        attrs: { target },
      });
    add(one.editor, "one ", "Kael");
    add(two.editor, "five ", "Ilsa");
    exchange(one.shared, two.shared);
    expect(save(one.shared, snapshot).text).toBe(
      "one [[Kael]]two three four five [[Ilsa]]six",
    );
    expect(two.editor.getJSON()).toEqual(one.editor.getJSON());
  });

  it("restores the line when a new reference is undone, with what the other typed", () => {
    const { snapshot, state } = store("one two three four");
    const [one, two] = [join(state), join(state)];
    one.editor.commands.insertContentAt(after(one.editor, "one "), {
      type: "reference",
      attrs: { target: "Kael" },
    });
    sync(one.shared, two.shared);
    type(two.editor, "three", " hello");
    sync(one.shared, two.shared);
    one.editor.commands.undo();
    expect(save(one.shared, snapshot).text).toBe("one two three hello four");
  });

  it("keeps the words of both in a text that was empty", () => {
    const { snapshot, state } = store("");
    const [one, two] = [join(state), join(state)];
    one.editor.commands.insertContentAt(1, "one ");
    two.editor.commands.insertContentAt(1, "two ");
    exchange(one.shared, two.shared);
    one.editor.commands.insertContentAt(1, "three ");
    two.editor.commands.insertContentAt(1, "four ");
    exchange(one.shared, two.shared);
    const { text } = save(one.shared, snapshot);
    expect(text.match(/one|two|three|four/g)?.sort()).toEqual([
      "four",
      "one",
      "three",
      "two",
    ]);
    expect(two.editor.getJSON()).toEqual(one.editor.getJSON());
  });
});

/** Deletes the node of a type at an index. */
function deleteNode(editor: Editor, type: string, index: number) {
  const from = find(editor, type, index);
  const { nodeSize } = editor.state.doc.nodeAt(from)!;
  editor.view.dispatch(editor.state.tr.delete(from, from + nodeSize));
}

/** Types at the start of the paragraph at an index. */
const typeIn = (editor: Editor, paragraph: number, words: string) =>
  editor.view.dispatch(
    editor.state.tr.insertText(words, find(editor, "paragraph", paragraph) + 1),
  );

// With text after them, because the editor adds an empty line after the last
// block of a text when that is a list or a table.
const EMPTY_TABLE = "| a | b |\n| - | - |\n|  |  |\n|  |  |\n|  |  |\n\nEnd";
const EMPTY_LIST = "- \n- \n- \n\nEnd";

describe("blocks that hold the same", () => {
  /** Two authors on three empty paragraphs. */
  function emptyParagraphs() {
    const { state } = store("Start");
    const first = join(state);
    for (let i = 0; i < 3; i++)
      first.editor.commands.insertContentAt(
        first.editor.state.doc.content.size,
        { type: "paragraph" },
      );
    return [first, join(Y.encodeStateAsUpdate(first.shared))] as const;
  }

  function twoAuthors(text: string) {
    const { state } = store(text);
    return [join(state), join(state)] as const;
  }

  type Author = ReturnType<typeof join>;

  /** Both act at once; returns the paragraphs both then have. */
  function atOnce(
    [one, two]: readonly [Author, Author],
    first: (editor: Editor) => void,
    second: (editor: Editor) => void,
  ): string[] {
    first(one.editor);
    second(two.editor);
    exchange(one.shared, two.shared);
    expect(two.editor.getJSON()).toEqual(one.editor.getJSON());
    const texts: string[] = [];
    read(one.shared).descendants((node) => {
      if (node.type.name === "paragraph") texts.push(node.textContent);
    });
    return texts;
  }

  it("keeps words typed in the last of three empty paragraphs when the first is deleted", () => {
    expect(
      atOnce(
        emptyParagraphs(),
        (editor) => deleteNode(editor, "paragraph", 1),
        (editor) => typeIn(editor, 3, "hello"),
      ),
    ).toEqual(["Start", "", "hello"]);
  });

  it("keeps them after both authors received changes from each other", () => {
    const authors = emptyParagraphs();
    atOnce(
      authors,
      (editor) => typeIn(editor, 0, "One "),
      (editor) =>
        editor.commands.insertContentAt(0, [
          { type: "paragraph" },
          { type: "paragraph" },
        ]),
    );
    expect(
      atOnce(
        authors,
        (editor) => deleteNode(editor, "paragraph", 0),
        (editor) => typeIn(editor, 1, "hello"),
      ),
    ).toEqual(["hello", "One Start", "", "", ""]);
  });

  it.each([0, 1, 2])(
    "keeps words typed in the other empty list items when item %i is deleted",
    (deleted) => {
      for (const typed of [0, 1, 2].filter((item) => item !== deleted)) {
        const texts = atOnce(
          twoAuthors(EMPTY_LIST),
          (editor) => deleteNode(editor, "listItem", deleted),
          (editor) => typeIn(editor, typed, "hello"),
        );
        const expected = ["", "", "", "End"];
        expected[typed] = "hello";
        expected.splice(deleted, 1);
        expect(texts).toEqual(expected);
      }
    },
  );

  it.each([1, 2, 3])(
    "keeps words typed in the other rows of an empty table when row %i is deleted",
    (deleted) => {
      for (const typed of [1, 2, 3].filter((row) => row !== deleted)) {
        const texts = atOnce(
          twoAuthors(EMPTY_TABLE),
          (editor) => deleteNode(editor, "tableRow", deleted),
          (editor) => typeIn(editor, typed * 2 + 1, "hello"),
        );
        const expected = ["a", "b", "", "", "", "", "", "", "End"];
        expected[typed * 2 + 1] = "hello";
        expected.splice(deleted * 2, 2);
        expect(texts).toEqual(expected);
      }
    },
  );

  /** Two authors on a table that one of them just inserted: 3 rows of 3. */
  function newTable() {
    const { state } = store("End");
    const first = join(state);
    first.editor.commands.setTextSelection(1);
    first.editor.commands.insertTable({ rows: 3, cols: 3 });
    return [first, join(Y.encodeStateAsUpdate(first.shared))] as const;
  }

  it.each<[string, (editor: Editor) => void, number]>([
    ["the first row is deleted", (editor) => editor.commands.deleteRow(), 6],
    [
      "the first column is deleted",
      (editor) => editor.commands.deleteColumn(),
      6,
    ],
    ["a row is added", (editor) => editor.commands.addRowBefore(), 12],
    ["a column is added", (editor) => editor.commands.addColumnBefore(), 12],
  ])(
    "keeps words typed in the last cell of a new table when %s",
    (_, change, cells) => {
      const texts = atOnce(
        newTable(),
        (editor) => {
          editor.commands.setTextSelection(find(editor, "paragraph") + 1);
          change(editor);
        },
        (editor) => typeIn(editor, 8, "hello"),
      );
      expect(texts).toEqual([
        ...Array<string>(cells - 1).fill(""),
        "hello",
        "End",
      ]);
    },
  );

  it.each([
    ["an empty list", EMPTY_LIST, "- \n- \n\nEnd", 0],
    [
      "an empty table",
      EMPTY_TABLE,
      "| a | b |\n| - | - |\n|  |  |\n|  |  |\n\nEnd",
      3,
    ],
    ["equal paragraphs", "Same\n\nSame\n\nSame", "Same\n\nSame", 0],
    [
      "equal paragraphs before one that stays",
      "One\n\nSame\n\nSame\n\nSame\n\nEnd",
      "Two\n\nSame\n\nSame\n\nEnd",
      1,
    ],
  ])(
    "removes the last ones when an outside write shortens %s",
    (_, before, changed, typed) => {
      const { state } = store(before);
      const { editor, shared } = join(state);
      const update = outsideWrite(state, changed);
      typeIn(editor, typed, "hello ");
      Y.applyUpdate(shared, update);
      expect(read(shared).textContent).toContain("hello ");
    },
  );

  it("keeps words typed in an empty cell when an outside write adds a column", () => {
    const { state } = store(EMPTY_TABLE);
    const { editor, shared } = join(state);
    const update = outsideWrite(
      state,
      "| a | b | c |\n| - | - | - |\n|  |  |  |\n|  |  |  |\n|  |  |  |\n\nEnd",
    );
    typeIn(editor, 5, "hello");
    Y.applyUpdate(shared, update);
    expect(read(shared).textContent).toBe("abchelloEnd");
  });

  it("keeps words typed in an empty item when an outside write fills the list", () => {
    const { state } = store(EMPTY_LIST);
    const { editor, shared } = join(state);
    const update = outsideWrite(state, "- one\n- two\n- three\n\nEnd");
    typeIn(editor, 0, "hello ");
    Y.applyUpdate(shared, update);
    expect(read(shared).textContent).toMatch(/hello/);
  });
});

it("keeps words typed at the moment another author's editor is opened again", () => {
  const { snapshot, state } = store("");
  const [one, two] = [join(state), join(state)];
  // Two texts are then next to each other in the paragraph.
  one.editor.commands.insertContentAt(1, "one ");
  two.editor.commands.insertContentAt(1, "two ");
  exchange(one.shared, two.shared);
  const saved = [one, two].map(({ editor, shared }, i) => {
    const [reopened, other] = [
      load(Y.encodeStateAsUpdate(shared)),
      load(Y.encodeStateAsUpdate([two, one][i]!.shared)),
    ];
    // The same author, who made one of the two texts.
    reopened.clientID = shared.clientID;
    editor.destroy();
    const typing = openEditor(other);
    typing.view.dispatch(
      typing.state.tr.insertText("hello", typing.state.doc.content.size - 1),
    );
    openEditor(reopened);
    exchange(reopened, other);
    return save(reopened, snapshot).text;
  });
  expect(saved).toEqual([
    expect.stringContaining("hello"),
    expect.stringContaining("hello"),
  ]);
});

function pressBackspace(editor: Editor) {
  const event = new KeyboardEvent("keydown", { key: "Backspace" });
  editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event));
}

/** Both send what they have before either receives. */
function exchange(one: Y.Doc, two: Y.Doc) {
  const [first, second] = [one, two].map((doc) => Y.encodeStateAsUpdate(doc));
  Y.applyUpdate(one, second!);
  Y.applyUpdate(two, first!);
}

// ── Random edits ──

const START = {
  text: `The king rode north.\n\n${FEAST_LINE}\n\n${VIAL_LINE}\n\nThe *court* and [[Kael]] mourned him.\n\n- first item\n- second item\n  - nested item\n\n> quoted words\n\n| Name | Role |\n| - | - |\n| Kael | smith |\n\nThe end came soon.`,
  sections: [
    section(FEAST, "The duke did it.\n\n- poison\n- wine"),
    section(VIAL, "The vial was blue."),
  ],
};

/** Many blocks that are the same as the one before them. */
const EQUAL = {
  text: `Same words.\n\nSame words.\n\nSame words.\n\n- \n- \n- \n\n${FEAST_LINE}\n\n| a | b |\n| - | - |\n|  |  |\n|  |  |\n|  |  |\n\n${VIAL_LINE}\n\nEnd.`,
  sections: [
    section(FEAST, "Same.\n\nSame.\n\n- \n- "),
    section(VIAL, "Same.\n\nSame."),
  ],
};

/** Blocks that two authors who each remove a part leave empty. */
const FRAGILE = {
  text: `- one\n- two\n\n${FEAST_LINE}\n\n> one\n>\n> two\n\n| one |\n| - |\n| two |\n\n${VIAL_LINE}\n\nEnd.`,
  sections: [
    section(FEAST, "one\n\ntwo"),
    section(VIAL, "- one\n- two\n\n1. three\n2. four"),
  ],
};

type Random = ReturnType<typeof randomNumbers>;

const pick = <T>(random: Random, items: readonly T[]): T =>
  items[random(items.length)]!;

/** Places between two words, and at the ends of a text. */
function places(editor: Editor): { pos: number; home: string | null }[] {
  const found: { pos: number; home: string | null }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const block = editor.state.doc.resolve(pos + 1).node(1);
    const home =
      block.type.name === SECTION ? (block.attrs.id as string) : null;
    for (let at = 0; at <= node.content.size; at++) {
      const around = node.textBetween(
        Math.max(0, at - 1),
        Math.min(node.content.size, at + 1),
        "",
        " ",
      );
      if (at === 0 || at === node.content.size || /\s/.test(around))
        found.push({ pos: pos + 1 + at, home });
    }
    return false;
  });
  return found;
}

/** The sections, or null for ordinary text, that each typed word is in. */
function homesOf(shared: Y.Doc): Map<string, (string | null)[]> {
  const homes = new Map<string, (string | null)[]>();
  read(shared).forEach((block) => {
    const home =
      block.type.name === SECTION ? (block.attrs.id as string) : null;
    const text = block.textBetween(0, block.content.size, " ", " ");
    for (const [word] of text.matchAll(/typed\d+x/g))
      homes.set(word, [...(homes.get(word) ?? []), home]);
  });
  return homes;
}

interface Text {
  text: string;
  sections: DraftSection[];
}

/** Outside changes that remove no block. */
const additions: ((random: Random, text: Text) => Text)[] = [
  (random, { text, sections }) => {
    const blocks = text.split("\n\n");
    blocks.splice(random(blocks.length + 1), 0, `Outside ${random(1000)}.`);
    return { text: blocks.join("\n\n"), sections };
  },
  (_, { text, sections }) => ({
    text: text.replaceAll("[[Kael]]", "[[Kael Vane]]"),
    sections,
  }),
  (random, { text, sections }) => {
    const [from, to] = pick(random, [
      ["king", "queen"],
      ["item", "[[thing]]"],
      ["The ", "**The** "],
      ["soon", "at last"],
      ["smith", "baker of bread"],
    ] as const);
    return { text: text.replace(from, to), sections };
  },
  (random, { text, sections }) => ({
    text,
    sections: sections.map((one) =>
      random(2)
        ? { ...one, body: `Outside ${random(1000)}.\n\n${one.body}` }
        : { ...one, body: one.body.replace("The", "Then the") },
    ),
  }),
];

/** Outside changes that remove or move blocks. */
const removals: typeof additions = [
  (random, { text, sections }) => {
    const blocks = text.split("\n\n");
    blocks.splice(random(blocks.length), 1);
    return { text: blocks.join("\n\n"), sections };
  },
  (random, { text, sections }) => {
    const blocks = text.split("\n\n");
    const [moved] = blocks.splice(random(blocks.length), 1);
    blocks.splice(random(blocks.length + 1), 0, moved!);
    return { text: blocks.join("\n\n"), sections };
  },
  (random, { text, sections }) => {
    const gone = pick(random, sections);
    return {
      text: gone ? text.replace(sectionMarker(gone.id), "") : text,
      sections: sections
        .filter((one) => one !== gone)
        .map((one) => ({ ...one, body: `${one.body} Changed.` })),
    };
  },
];

type Edit = (editor: Editor, random: Random, author: number) => void;

const select = (editor: Editor, random: Random) => {
  const [one, two] = [
    pick(random, places(editor)),
    pick(random, places(editor)),
  ];
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, one.pos, two.pos),
    ),
  );
};

const LEAVES = [
  { type: "hardBreak" },
  { type: "reference", attrs: { target: "Ilsa" } },
];

const harmless: Edit[] = [
  (editor, random) => {
    const { pos } = pick(random, places(editor));
    editor.commands.insertContentAt(pos, pick(random, LEAVES));
  },
  (editor, random) => {
    select(editor, random);
    editor.commands.toggleBold();
  },
  (editor, random) => {
    editor.commands.setTextSelection(pick(random, places(editor)).pos);
    // In an empty list item, Enter removes the item.
    if (editor.state.selection.$from.parent.content.size > 0)
      editor.commands.enter();
  },
];

const deleting: Edit[] = [
  (editor, random) => {
    select(editor, random);
    pressBackspace(editor);
  },
  (editor, random) => {
    editor.commands.setTextSelection(pick(random, places(editor)).pos);
    pick(random, [
      () => editor.commands.sinkListItem("listItem"),
      () => editor.commands.liftListItem("listItem"),
      () => editor.commands.addRowAfter(),
      () => editor.commands.addColumnBefore(),
      () => editor.commands.deleteRow(),
      () => editor.commands.deleteColumn(),
      () => editor.commands.joinBackward(),
      () => editor.commands.toggleBlockquote(),
      () => editor.commands.toggleHeading({ level: 2 }),
    ])();
  },
  (editor) => editor.commands.undo(),
];

/** Edits that fit the schema, but often not together with another author's. */
const breaking: Edit[] = [
  // Each author removes another one of the two blocks in a list or quote.
  (editor, random, author) => {
    const { doc, tr } = editor.state;
    const parts: [number, number][] = [];
    doc.descendants((node, pos) => {
      if (node.isTextblock || node.childCount !== 2) return;
      const [first, second] = [node.child(0), node.child(1)];
      const start = pos + 1 + (author % 2 ? first.nodeSize : 0);
      parts.push([start, start + (author % 2 ? second : first).nodeSize]);
    });
    // Few to choose from, so that they often pick the same one.
    if (parts.length)
      editor.view.dispatch(tr.delete(...pick(random, parts.slice(0, 2))));
  },
  // Two authors who move one section both insert it.
  (editor, random) => {
    const { doc, tr } = editor.state;
    let from = -1;
    doc.forEach((node, offset) => {
      if (node.type.name === SECTION) from = offset;
    });
    if (from === -1) return;
    const moved = doc.nodeAt(from)!;
    tr.delete(from, from + moved.nodeSize);
    const starts = [0];
    tr.doc.forEach((node, offset) => starts.push(offset + node.nodeSize));
    editor.view.dispatch(tr.insert(pick(random, starts), moved));
  },
  (editor) => editor.commands.undo(),
  (editor) => editor.commands.redo(),
];

const sectionsOf = (editor: Editor): [id: string, words: string][] =>
  editor.state.doc.content.content
    .filter(({ type }) => type.name === SECTION)
    .map((node) => [node.attrs.id as string, node.textContent]);

/** Runs one seed; returns the saved text's homes of every word typed. */
function run(
  seed: number,
  authorCount: number,
  outside: typeof additions,
  edits: Edit[],
  start: Text = START,
  editsOf = 3,
) {
  const random = randomNumbers(seed);
  repeatClients(seed);
  const { snapshot, state } = store(start.text, start.sections);
  const authors = Array.from({ length: authorCount }, () => join(state));
  let repairs = 0;
  const server = load(state);
  const typed = new Map<string, string | null>();
  const repair = (shared: Y.Doc) => {
    const { changed, separated } = repairSharedDocument(
      fragmentOf(shared),
      schema,
    );
    if (changed) repairs++;
    for (const { id, copyOf } of separated)
      if (copyOf !== null) copies.set(id, copyOf);
  };
  // Sections that got a new id, and the one each is a copy of.
  const copies = new Map<string, string>();
  for (let round = 0; round < 6; round++) {
    for (const [i, author] of authors.entries()) {
      // An author leaves the text and opens it again, with its document kept.
      if (random(8) === 0) {
        author.editor.destroy();
        author.editor = openEditor(author.shared);
      }
      const { editor } = author;
      // Editing waits for the repair of a damaged document.
      if (!editor.isEditable) continue;
      if (random(editsOf) === 0) {
        const before = sectionsOf(editor);
        pick(random, edits)(editor, random, i);
        // The editor gives the second of two equal sections an id if it moves.
        for (const [id, words] of sectionsOf(editor)) {
          const moved = before.find(([, same]) => same === words);
          if (moved && !before.some(([known]) => known === id))
            copies.set(id, moved[0]);
        }
      }
      const { pos, home } = pick(random, places(editor));
      const word = `typed${typed.size}x`;
      const { doc, tr } = editor.state;
      const before = doc.resolve(pos).nodeBefore;
      const text =
        before && !/\s$/.test(before.text ?? "") ? ` ${word} ` : `${word} `;
      editor.view.dispatch(tr.insertText(text, pos));
      typed.set(word, home);
    }
    if (random(2)) {
      // The server saves what it has, and then the stored text is changed.
      repair(server);
      const stored = save(server, snapshot);
      const changed = pick(random, outside)(random, stored);
      // Two servers may write the same change from the same state.
      const from = Y.encodeStateAsUpdate(server);
      // The server may have more by now than it saved.
      if (random(2)) sync(pick(random, authors).shared, server);
      const live = random(2) ? Y.encodeStateAsUpdate(server) : undefined;
      const [update, again] = [1, 2].map(() =>
        outsideWrite(from, changed.text, changed.sections, live),
      ) as [Uint8Array, Uint8Array];
      Y.applyUpdate(pick(random, authors).shared, again);
      // Authors may get it before what it follows, or much later.
      const receiver = pick(random, [server, ...authors.map((a) => a.shared)]);
      Y.applyUpdate(receiver, update);
      if (receiver !== server && random(2)) Y.applyUpdate(server, update);
    }
    const documents = [server, ...authors.map(({ shared }) => shared)];
    for (let i = random(4); i > 0; i--)
      sync(pick(random, documents), pick(random, documents));
  }

  const documents = [server, ...authors.map(({ shared }) => shared)];
  sync(...documents);
  repair(server);
  sync(...documents);
  const saved = save(server, snapshot);
  for (const { editor, shared } of authors) {
    expect(fragmentOf(shared).toString()).toBe(fragmentOf(server).toString());
    expect(save(shared, snapshot)).toEqual(saved);
    expect(editor.isEditable).toBe(true);
    expect(editor.state.doc.textContent).toBe(read(server).textContent);
  }
  // What was saved opens again, as the same text with the same sections.
  const reopened = store(saved.text, saved.sections);
  expect(save(load(reopened.state), reopened.snapshot)).toEqual(saved);
  const original = (home: string | null): string | null =>
    home !== null && copies.has(home) ? original(copies.get(home)!) : home;
  const homes = [...homesOf(server)].map(
    ([word, found]) => [word, new Set(found.map(original))] as const,
  );
  return {
    typed: new Map([...typed].map(([word, home]) => [word, original(home)])),
    homes: new Map(homes),
    repairs,
  };
}

describe("random edits by several authors and outside writes, in any order", () => {
  it("keeps every typed word, in its own section, when nothing is removed", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { typed, homes } = run(seed, 2 + (seed % 2), additions, harmless);
      for (const [word, home] of typed) {
        expect(homes.get(word), `seed ${seed}: ${word}`).toEqual(
          new Set([home]),
        );
      }
      closeEditors();
    }
  }, 120_000);

  it("never moves a word to another section, whatever is removed", () => {
    for (let seed = 101; seed <= 150; seed++) {
      const { typed, homes } = run(
        seed,
        2 + (seed % 2),
        [...additions, ...removals],
        [...harmless, ...deleting],
      );
      for (const [word, found] of homes)
        expect(found, `seed ${seed}: ${word}`).toEqual(
          new Set([typed.get(word)]),
        );
      closeEditors();
    }
  }, 120_000);

  it("does both in a text with many equal blocks", () => {
    for (let seed = 201; seed <= 230; seed++) {
      const kept = run(seed, 2, additions, harmless, EQUAL);
      for (const [word, home] of kept.typed)
        expect(kept.homes.get(word), `seed ${seed}: ${word}`).toEqual(
          new Set([home]),
        );
      closeEditors();
      const { typed, homes } = run(
        seed,
        2,
        [...additions, ...removals],
        [...harmless, ...deleting],
        EQUAL,
      );
      for (const [word, found] of homes)
        expect(found, `seed ${seed}: ${word}`).toEqual(
          new Set([typed.get(word)]),
        );
      closeEditors();
    }
  }, 120_000);

  it("never moves a word to another section while authors break, undo and redo", () => {
    let repairs = 0;
    for (let seed = 301; seed <= 350; seed++) {
      const result = run(
        seed,
        2 + (seed % 2),
        [...additions, ...removals],
        breaking,
        FRAGILE,
        1,
      );
      repairs += result.repairs;
      for (const [word, found] of result.homes) {
        const home = result.typed.get(word);
        // An undo can take a section's id away until the repair.
        if (home === "")
          expect(found, `seed ${seed}: ${word}`).not.toContain(null);
        else expect(found, `seed ${seed}: ${word}`).toEqual(new Set([home]));
      }
      closeEditors();
    }
    // Otherwise these edits no longer lead to documents that need one.
    expect(repairs).toBeGreaterThan(10);
  }, 120_000);

  it("keeps every word of one author, never outside its section, while another makes blocks, undoes and redoes", () => {
    const at = (editor: Editor, random: Random) =>
      editor.commands.setTextSelection(pick(random, places(editor)).pos);
    const making: Edit[] = [
      ...harmless,
      (editor) => editor.commands.toggleBulletList(),
      (editor) => editor.commands.toggleBlockquote(),
      (editor) => editor.commands.toggleHeading({ level: 3 }),
      (editor) => editor.commands.toggleCodeBlock(),
      (editor) => editor.commands.insertTable({ rows: 2, cols: 2 }),
      (editor) => editor.commands.addRowAfter(),
      (editor) => editor.commands.addColumnBefore(),
      (editor) => {
        const made = makeSection(editor.state);
        if (made) editor.view.dispatch(made);
      },
    ];
    for (let seed = 501; seed <= 560; seed++) {
      const random = randomNumbers(seed);
      repeatClients(seed);
      const { state } = store(START.text, START.sections);
      const [one, two] = [join(state), join(state)];
      const typed = new Map<string, string | null>();
      const repair = () => {
        sync(one.shared, two.shared);
        const { separated } = repairSharedDocument(
          fragmentOf(one.shared),
          schema,
        );
        expect(separated, `seed ${seed}`).toEqual([]);
        sync(one.shared, two.shared);
      };
      for (let round = 0; round < 12; round++) {
        pick(random, [
          () => {
            at(one.editor, random);
            pick(random, making)(one.editor, random, 0);
          },
          () => one.editor.commands.undo(),
          () => one.editor.commands.undo(),
          () => one.editor.commands.redo(),
        ])();
        repair();
        const { pos, home } = pick(random, places(two.editor));
        const word = `typed${typed.size}x`;
        two.editor.view.dispatch(
          two.editor.state.tr.insertText(` ${word} `, pos),
        );
        typed.set(word, home);
        repair();
      }
      const homes = homesOf(two.shared);
      for (const [word, home] of typed) {
        expect(homes.has(word), `seed ${seed}: ${word}`).toBe(true);
        if (home !== null)
          expect(homes.get(word), `seed ${seed}: ${word}`).not.toContain(null);
      }
      expect(two.editor.getJSON()).toEqual(one.editor.getJSON());
      closeEditors();
    }
  }, 120_000);

  it("keeps a word typed in an equal block unless that block is deleted", () => {
    const kinds = [
      { text: "- \n- \n- \n- \n- \n\nEnd", type: "listItem" },
      { text: "> - \n> - \n> - \n> - \n\nEnd", type: "listItem" },
      {
        text: `| a |\n| - |\n${"|  |\n".repeat(5)}\nEnd`,
        type: "tableRow",
      },
      { text: "a\n\n".repeat(5), type: "paragraph" },
    ];
    for (let seed = 401; seed <= 480; seed++) {
      const random = randomNumbers(seed);
      repeatClients(seed);
      const { text, type: kind } = pick(random, kinds);
      const { state } = store(text);
      const [one, two] = [join(state), join(state)];
      for (let round = 0; round < 3; round++) {
        const blocks: { from: number; to: number }[] = [];
        one.editor.state.doc.descendants((node, pos) => {
          if (node.type.name === kind)
            blocks.push({ from: pos, to: pos + node.nodeSize });
        });
        const deleted = random(blocks.length);
        const typedIn =
          (deleted + 1 + random(blocks.length - 1)) % blocks.length;
        const place = TextSelection.near(
          two.editor.state.doc.resolve(blocks[typedIn]!.from + 1),
        ).from;
        deleteNode(one.editor, kind, deleted);
        two.editor.view.dispatch(
          two.editor.state.tr.insertText(`word${round}x`, place),
        );
        exchange(one.shared, two.shared);
        expect(two.editor.getJSON()).toEqual(one.editor.getJSON());
        expect(read(one.shared).textContent, `seed ${seed}`).toContain(
          `word${round}x`,
        );
      }
      closeEditors();
    }
  }, 120_000);
});

it("keeps the tables of an open text that grows past the limit for tables", () => {
  const rows = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => `| r${from + i} | b | c |`).join(
      "\n",
    );
  // The limit counts every "|" of the text, also in its code.
  const code = "```\n" + "|".repeat(9_500) + "\n```";
  const before = `Start\n\n| a | b | c |\n| - | - | - |\n${rows(0, 115)}\n\n${code}\n\nEnd`;
  const { snapshot, state } = store(before);
  expect(snapshot.tables).toBe(true);
  const { editor, shared } = join(state);
  type(editor, "Start", " hello");
  const grown = before.replace("\n\n```", `\n${rows(115, 20)}\n\n\`\`\``);
  expect(parseMarkdown(schema, grown).tables).toBe(false);
  const { tables } = snapshot;
  const { doc } = parseMarkdown(schema, grown, [], { tables });
  Y.applyUpdate(shared, outsideWriteUpdate(state, FIELD, doc));
  type(editor, "r130", " there");
  const saved = save(shared, snapshot).text;
  expect(read(shared).child(1).type.name).toBe("table");
  expect(saved).toContain("Start hello\n\n| a");
  expect(saved).toMatch(/\n\| r130 there +\| b/);
}, 60_000);
