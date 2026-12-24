import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Editor, getSchema } from "@tiptap/core";
import { Collaboration } from "@tiptap/extension-collaboration";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import * as Y from "yjs";
import { KEPT_MARKS, MARKED_NODES } from "./inline-marks.js";
import {
  parseMarkdown,
  serializeMarkdown,
  serializeSections,
  type MarkdownSnapshot,
} from "./markdown.js";
import type { DraftSection } from "./section-markers.js";
import {
  readSharedDocument,
  sharedDocumentExtensions,
  writeSharedDocument,
} from "./shared.js";
import {
  FEAST,
  FEAST_LINE,
  formattedSamples,
  markdownSamples,
  section,
  sectionSamples,
} from "./test-samples.js";

const FIELD = "text";
const schema = getSchema(sharedDocumentExtensions({ sections: true }));

const samples: Record<string, { text: string; sections: DraftSection[] }> = {
  ...Object.fromEntries(
    Object.entries({ ...markdownSamples, ...formattedSamples }).map(
      ([name, text]) => [name, { text, sections: [] }],
    ),
  ),
  ...Object.fromEntries(
    Object.entries(sectionSamples).map(([name, sample]) => [
      `secret sections: ${name}`,
      sample,
    ]),
  ),
};

const editors: Editor[] = [];

beforeAll(() => {
  // jsdom has no ClipboardEvent, which pasteHTML makes.
  vi.stubGlobal("ClipboardEvent", class extends Event {});
});

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
});

/** The stored state of a text, as a server makes it. */
function store(text: string, sections: DraftSection[] = []) {
  const snapshot = parseMarkdown(schema, text, sections);
  const shared = new Y.Doc();
  writeSharedDocument(shared.getXmlFragment(FIELD), snapshot.doc);
  return { snapshot, state: Y.encodeStateAsUpdate(shared) };
}

function load(state: Uint8Array): Y.Doc {
  const shared = new Y.Doc();
  Y.applyUpdate(shared, state);
  return shared;
}

function read(shared: Y.Doc) {
  return readSharedDocument(shared.getXmlFragment(FIELD), schema);
}

function save(shared: Y.Doc, snapshot: MarkdownSnapshot) {
  const doc = read(shared);
  const text = serializeMarkdown(doc, snapshot);
  return { text, sections: serializeSections(doc, text, snapshot) };
}

/** An author's editor on the stored state, and their copy of the document. */
function join(state: Uint8Array) {
  const element = document.createElement("div");
  document.body.append(element);
  const shared = load(state);
  const editor = new Editor({
    element,
    extensions: [
      ...sharedDocumentExtensions({ sections: true }),
      Collaboration.configure({ document: shared, field: FIELD }),
    ],
  });
  editors.push(editor);
  return { editor, shared };
}

/** Sends each document what it lacks of the others. */
function sync(...documents: Y.Doc[]) {
  for (const from of documents)
    for (const to of documents)
      if (from !== to)
        Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
}

/** The start of the first node of a type. */
function find(editor: Editor, type: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.type.name === type) found = pos;
  });
  if (found === -1) throw new Error(`There is no ${type} in the document`);
  return found;
}

describe("a text kept in a shared document", () => {
  it.each(Object.entries(samples))(
    "comes back exactly as written: %s",
    (_, { text, sections }) => {
      const { snapshot, state } = store(text, sections);
      const shared = load(state);
      expect(save(shared, snapshot)).toEqual({ text, sections });
      expect(read(shared).toJSON()).toEqual(snapshot.doc.toJSON());
      expect(read(shared).eq(snapshot.doc)).toBe(true);
    },
  );

  it.each(Object.entries(samples))(
    "keeps every other block when an author adds a line: %s",
    (_, { text, sections }) => {
      const { snapshot, state } = store(text, sections);
      const { editor, shared } = join(state);
      editor.commands.insertContentAt(0, {
        type: "paragraph",
        content: [{ type: "text", text: "New" }],
      });
      const blocks = read(shared).content.content;
      expect(blocks[0]!.textContent).toBe("New");
      const { doc } = snapshot;
      expect(
        blocks.slice(1, 1 + doc.childCount).map((block) => block.toJSON()),
      ).toEqual(doc.content.content.map((block) => block.toJSON()));
    },
  );

  it("throws for content that doesn't fit the schema, and leaves it there", () => {
    const shared = new Y.Doc();
    const fragment = shared.getXmlFragment(FIELD);
    fragment.insert(0, [new Y.XmlElement("fromLaterRelease")]);
    expect(() => readSharedDocument(fragment, schema)).toThrow(
      "fromLaterRelease",
    );
    expect(fragment.length).toBe(1);
  });

  it("reads as an empty text before anything is written", () => {
    expect(serializeMarkdown(read(new Y.Doc()))).toBe("");
  });

  it("keeps an author's edit to one block when a server rewrites another", () => {
    const { snapshot, state } = store("First **[[Kael]]**\n\n* second\n");
    const { editor, shared } = join(state);
    const server = load(state);
    editor.commands.insertContentAt(1, "The ");
    writeSharedDocument(
      server.getXmlFragment(FIELD),
      parseMarkdown(schema, "First **[[Kael]]**\n\n* changed\n").doc,
    );
    sync(shared, server);
    expect(save(server, snapshot).text).toBe(
      "The First **[[Kael]]**\n\n* changed\n",
    );
    expect(read(shared).eq(read(server))).toBe(true);
  });
});

describe("formatting a reference that several authors edit", () => {
  function twoAuthors(text: string) {
    const { snapshot, state } = store(text);
    const [one, two] = [join(state), join(state)];
    const selectReference = (editor: Editor) =>
      editor.view.dispatch(
        editor.state.tr.setSelection(
          NodeSelection.create(editor.state.doc, find(editor, "reference")),
        ),
      );
    selectReference(one.editor);
    selectReference(two.editor);
    const texts = () => {
      sync(one.shared, two.shared);
      expect(two.editor.getJSON()).toEqual(one.editor.getJSON());
      expect(read(one.shared).toJSON()).toEqual(one.editor.getJSON());
      return [one, two].map(({ shared }) => save(shared, snapshot).text);
    };
    return { one: one.editor, two: two.editor, texts };
  }

  it("shows one author's bold to the other, and its removal", () => {
    const { one, two, texts } = twoAuthors("See [[Kael]] now.");
    one.commands.toggleBold();
    expect(texts()).toEqual(Array(2).fill("See **[[Kael]]** now."));
    two.commands.toggleBold();
    expect(texts()).toEqual(Array(2).fill("See [[Kael]] now."));
  });

  it("keeps both when one makes it bold while the other makes it italic", () => {
    const { one, two, texts } = twoAuthors("See [[Kael]] now.");
    one.commands.toggleBold();
    two.commands.toggleItalic();
    expect(texts()).toEqual(Array(2).fill("See ***[[Kael]]*** now."));
  });

  it("undoes an author's own bold and keeps the other author's words", () => {
    const { one, two, texts } = twoAuthors("See [[Kael]] now.");
    one.commands.toggleBold();
    texts();
    two.commands.insertContentAt(1, "Go. ");
    texts();
    one.commands.undo();
    expect(texts()).toEqual(Array(2).fill("Go. See [[Kael]] now."));
    one.commands.redo();
    expect(texts()).toEqual(Array(2).fill("Go. See **[[Kael]]** now."));
  });

  it("keeps words typed beside it while the other author adds a line above", () => {
    const { one, two, texts } = twoAuthors(
      "First\n\nSee **[[Kael]]** now.\n\nLast",
    );
    const start = find(one, "reference") - "See ".length - 1;
    one.commands.insertContentAt(start, {
      type: "paragraph",
      content: [{ type: "text", text: "New" }],
    });
    two.commands.insertContentAt(start + 1, "Go. ");
    expect(texts()).toEqual(
      Array(2).fill("First\n\nNew\n\nGo. See **[[Kael]]** now.\n\nLast"),
    );
  });

  it("keeps the formatting of a pasted reference", () => {
    const { one, texts } = twoAuthors("See [[Kael]] now.");
    one.view.dispatch(
      one.state.tr.setSelection(TextSelection.create(one.state.doc, 1)),
    );
    one.view.pasteHTML(
      '<p><strong><span data-reference-target="Ilsa">Ilsa</span></strong> </p>',
    );
    expect(texts()[1]).toContain("**[[Ilsa]]**");
  });
});

describe("a secret section that several authors edit", () => {
  const text = `One\n\n${FEAST_LINE}\n\nTwo`;
  const sections = [section(FEAST, "The duke did it.")];

  it("keeps its id for each author, and through another's edit in it", () => {
    const { snapshot, state } = store(text, sections);
    const [one, two] = [join(state), join(state)];
    one.editor.commands.insertContentAt(
      find(one.editor, "restrictedSection") + 2,
      "Yes. ",
    );
    sync(one.shared, two.shared);
    expect(save(two.shared, snapshot)).toEqual({
      text,
      sections: [section(FEAST, "Yes. The duke did it.")],
    });
    expect(two.editor.getJSON()).toEqual(one.editor.getJSON());
  });

  it("gives a pasted copy one id, the same for both authors", () => {
    const { snapshot, state } = store(text, sections);
    const [one, two] = [join(state), join(state)];
    const { editor } = one;
    const start = find(editor, "restrictedSection");
    const { dom } = editor.view.serializeForClipboard(
      NodeSelection.create(editor.state.doc, start).content(),
    );
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1)),
    );
    editor.view.pasteHTML(dom.innerHTML);
    sync(one.shared, two.shared);

    const saved = save(two.shared, snapshot);
    expect(saved).toEqual(save(one.shared, snapshot));
    expect(saved.sections.map(({ body }) => body)).toEqual([
      "The duke did it.",
      "The duke did it.",
    ]);
    expect(saved.sections[0]!.id).not.toBe(FEAST);
    expect(saved.sections[1]).toEqual(sections[0]);
  });
});

it("keeps every mark on every inline node of the schema", () => {
  const inline = Object.values(schema.nodes).filter(
    (type) => type.isInline && !type.isText,
  );
  expect(inline.map(({ name }) => name).sort()).toEqual(
    [...MARKED_NODES].sort(),
  );
  expect(Object.keys(schema.marks).sort()).toEqual([...KEPT_MARKS].sort());
});

/** The same numbers on every run, so that a failure can be repeated. */
function randomNumbers(seed: number) {
  let state = Math.imul(seed, 2654435761);
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

it("gives three authors the same text after random edits made at the same time", () => {
  const text = `Some **bold [[Kael]]** text\n\n- one [[Ilsa]]\n- *two* 😀\n\n${FEAST_LINE}\n\n| a | [[b]] |\n| - | - |\n| c | d |\n`;
  for (let seed = 1; seed <= 15; seed++) {
    const random = randomNumbers(seed);
    const { snapshot, state } = store(text, [section(FEAST, "By [[Kael]]")]);
    const authors = [join(state), join(state), join(state)];
    for (let round = 0; round < 5; round++) {
      for (const { editor } of authors) {
        const { doc } = editor.state;
        const near = () => {
          const $pos = doc.resolve(random(doc.content.size + 1));
          // Not between the two halves of the emoji, where no caret can be.
          const half = $pos.nodeAfter?.text?.startsWith("\uDE00");
          return half ? doc.resolve($pos.pos + 1) : $pos;
        };
        editor.view.dispatch(
          editor.state.tr.setSelection(TextSelection.between(near(), near())),
        );
        const edits = [
          () => editor.commands.toggleBold(),
          () => editor.commands.toggleItalic(),
          () => editor.commands.toggleCode(),
          () => editor.commands.setLink({ href: "https://a.example" }),
          () => editor.commands.insertContent("new "),
          () => editor.commands.deleteSelection(),
          () => editor.commands.undo(),
        ];
        edits[random(edits.length)]!();
      }
      sync(...authors.map(({ shared }) => shared));
    }
    const [first, ...others] = authors.map(({ shared }) =>
      save(shared, snapshot),
    );
    for (const other of others) expect(other, `seed ${seed}`).toEqual(first);
    for (const { editor, shared } of authors)
      expect(serializeMarkdown(editor.state.doc), `seed ${seed}`).toBe(
        serializeMarkdown(read(shared)),
      );
    editors.splice(0).forEach((editor) => editor.destroy());
  }
}, 60_000);
