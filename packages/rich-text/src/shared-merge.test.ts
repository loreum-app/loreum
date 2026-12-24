import { describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import * as Y from "yjs";
import { parseMarkdown } from "./markdown.js";
import { sectionMarker, type DraftSection } from "./section-markers.js";
import { SECTION } from "./secret-sections.js";
import { repairSharedDocument, writeSharedDocument } from "./shared.js";
import { FEAST, FEAST_LINE, VIAL, section } from "./test-samples.js";
import {
  FIELD,
  closeEditors,
  join,
  load,
  randomNumbers,
  read,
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
function outsideWrite(
  state: Uint8Array,
  text: string,
  sections: DraftSection[] = [],
): Uint8Array {
  const server = load(state);
  const before = Y.encodeStateVector(server);
  writeSharedDocument(
    fragmentOf(server),
    parseMarkdown(schema, text, sections).doc,
  );
  return Y.encodeStateAsUpdate(server, before);
}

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

  it("changes nothing in the shared document when the text is the same", () => {
    const { state } = store("- a\n- [[b]]\n\n**c** d");
    expect(outsideWrite(state, "- a\n- [[b]]\n\n**c** d")).toEqual(
      Y.encodeStateAsUpdate(load(state), Y.encodeStateVector(load(state))),
    );
  });
});

describe("two authors who edit at the same moment", () => {
  it("never puts words typed in a section into the next, when the other deletes from one into the other", () => {
    const { snapshot, state } = store(`${FEAST_LINE}\n\n${VIAL_LINE}`, [
      section(FEAST, "The duke"),
      section(VIAL, "The vial"),
    ]);
    const [one, two] = [join(state), join(state)];
    type(two.editor, "The duke", " hello");
    const { editor } = one;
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

type Edit = (editor: Editor, random: Random) => void;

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

const harmless: Edit[] = [
  (editor, random) => {
    select(editor, random);
    editor.commands.toggleBold();
  },
  (editor, random) => {
    editor.commands.setTextSelection(pick(random, places(editor)).pos);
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

/** Runs one seed; returns the saved text's homes of every word typed. */
function run(
  seed: number,
  authorCount: number,
  outside: typeof additions,
  edits: Edit[],
) {
  const random = randomNumbers(seed);
  const { snapshot, state } = store(START.text, START.sections);
  const authors = Array.from({ length: authorCount }, () => join(state));
  const server = load(state);
  const typed = new Map<string, string | null>();
  const repair = (shared: Y.Doc) => {
    const { separated } = repairSharedDocument(fragmentOf(shared), schema);
    for (const { id, copyOf } of separated) copies.set(id, copyOf);
  };
  // Sections that a repair gave a new id, and the one each is a copy of.
  const copies = new Map<string, string>();
  for (let round = 0; round < 6; round++) {
    for (const { editor } of authors) {
      if (random(3) === 0) pick(random, edits)(editor, random);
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
      const update = outsideWrite(
        Y.encodeStateAsUpdate(server),
        changed.text,
        changed.sections,
      );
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
});
