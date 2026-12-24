import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { Collaboration } from "@tiptap/extension-collaboration";
import * as Y from "yjs";
import {
  parseMarkdown,
  serializeMarkdown,
  serializeSections,
} from "./markdown.js";
import { sectionMarker, type DraftSection } from "./section-markers.js";
import {
  SHARED_DOCUMENT_LIMITS,
  readSharedDocument,
  repairSharedDocument,
  sharedDocumentExtensions,
  writeSharedDocument,
} from "./shared.js";
import { FEAST, FEAST_LINE, section } from "./test-samples.js";
import {
  FIELD,
  join,
  load,
  read,
  save,
  schema,
  store,
  sync,
} from "./test-shared.js";

const fragmentOf = (shared: Y.Doc) => shared.getXmlFragment(FIELD);

const element = (name: string, ...children: (Y.XmlElement | Y.XmlText)[]) => {
  const made = new Y.XmlElement(name);
  made.insert(0, children);
  return made;
};

/** The element with `words` in it that has the given name. */
function elementOf(shared: Y.Doc, name: string, words: string): Y.XmlElement {
  const all = [...fragmentOf(shared).createTreeWalker(() => true)];
  const found = all.filter(
    (one): one is Y.XmlElement =>
      one instanceof Y.XmlElement &&
      one.nodeName === name &&
      one.toString().includes(words),
  );
  if (!found.length) throw new Error(`There is no ${name} with "${words}"`);
  return found.at(-1)!;
}

function removeElement(shared: Y.Doc, name: string, words: string) {
  const gone = elementOf(shared, name, words);
  const parent = gone.parent as Y.XmlElement;
  parent.delete(parent.toArray().indexOf(gone), 1);
}

/** Copies of one document after each author removed something else. */
function merged(
  text: string,
  removals: [name: string, words: string][],
  sections: DraftSection[] = [],
) {
  const { snapshot, state } = store(text, sections);
  const copies = removals.map(([name, words]) => {
    const copy = load(state);
    removeElement(copy, name, words);
    return copy;
  });
  const server = load(state);
  sync(server, ...copies);
  return { snapshot, server };
}

const damages: [string, string, [string, string][], string][] = [
  [
    "a list without items",
    "Before\n\n- one\n- two",
    [
      ["listItem", "one"],
      ["listItem", "two"],
    ],
    "Before\n\n-",
  ],
  [
    "a quote without blocks",
    "Before\n\n> one\n>\n> two",
    [
      ["paragraph", "one"],
      ["paragraph", "two"],
    ],
    "Before\n\n>",
  ],
  [
    "a list item that starts with a nested list",
    "- one\n  - two",
    [["paragraph", "one"]],
    "- - two",
  ],
  [
    "a table without rows",
    "Before\n\n| one |\n| - |\n| two |",
    [
      ["tableRow", "one"],
      ["tableRow", "two"],
    ],
    "Before\n\n|   |\n| - |",
  ],
  [
    "a table without cells",
    "Before\n\n| one | two |\n| - | - |",
    [
      ["tableHeader", "one"],
      ["tableHeader", "two"],
    ],
    "Before\n\n|   |\n| - |\n|   |",
  ],
  [
    "a text without blocks",
    "one\n\ntwo",
    [
      ["paragraph", "one"],
      ["paragraph", "two"],
    ],
    "",
  ],
];

describe("repairing a shared document", () => {
  it.each(damages)("restores %s", (_, text, removals, repaired) => {
    const { snapshot, server } = merged(text, removals);
    expect(repairSharedDocument(fragmentOf(server), schema)).toEqual({
      changed: true,
      separated: [],
      update: expect.any(Uint8Array) as Uint8Array,
    });
    expect(save(server, snapshot).text).toBe(repaired);
  });

  it("refuses to read a damaged document, and leaves it as it is", () => {
    const { server } = merged(damages[0]![1], damages[0]![2]);
    const before = fragmentOf(server).toString();
    expect(() => read(server)).toThrow(
      expect.objectContaining({ name: "RichTextError", reason: "damaged" }),
    );
    expect(fragmentOf(server).toString()).toBe(before);
  });

  it("fills a secret section that lost all its blocks, and keeps its id", () => {
    const { snapshot, server } = merged(
      FEAST_LINE,
      [
        ["paragraph", "one"],
        ["paragraph", "two"],
      ],
      [section(FEAST, "one\n\ntwo")],
    );
    repairSharedDocument(fragmentOf(server), schema);
    expect(save(server, snapshot)).toEqual({
      text: FEAST_LINE,
      sections: [section(FEAST, "")],
    });
  });

  it.each(damages)(
    "changes nothing the second time, and is the same on two servers: %s",
    (_, text, removals) => {
      const { server } = merged(text, removals);
      const other = load(Y.encodeStateAsUpdate(server));
      repairSharedDocument(fragmentOf(server), schema);
      repairSharedDocument(fragmentOf(other), schema);
      expect(Y.encodeStateAsUpdate(other)).toEqual(
        Y.encodeStateAsUpdate(server),
      );
      const once = Y.encodeStateAsUpdate(server);
      sync(server, other);
      expect(repairSharedDocument(fragmentOf(server), schema)).toEqual({
        changed: false,
        separated: [],
        update: null,
      });
      expect(Y.encodeStateAsUpdate(server)).toEqual(once);
    },
  );

  it.each(damages)(
    "keeps text once when two servers repair different states at once: %s",
    (_, text, removals) => {
      const { server } = merged(`${text}\n\nLast`, removals);
      const other = load(Y.encodeStateAsUpdate(server));
      const last = elementOf(other, "paragraph", "Last").get(0) as Y.XmlText;
      last.insert(4, " words");
      repairSharedDocument(fragmentOf(server), schema);
      repairSharedDocument(fragmentOf(other), schema);
      sync(server, other);
      repairSharedDocument(fragmentOf(server), schema);
      const { textContent } = read(server);
      expect(textContent.match(/Last words/g)).toHaveLength(1);
      expect(textContent.match(/two/g)?.length ?? 0).toBeLessThanOrEqual(1);
    },
  );

  it("keeps an item that an author adds to the list while it is repaired", () => {
    const { snapshot, state } = store("- one\n- two");
    const [first, second, late] = [load(state), load(state), load(state)];
    removeElement(first, "listItem", "one");
    removeElement(second, "listItem", "two");
    elementOf(late, "bulletList", "one").insert(1, [
      element("listItem", element("paragraph", new Y.XmlText("new"))),
    ]);
    const server = load(state);
    sync(server, first, second);
    repairSharedDocument(fragmentOf(server), schema);
    sync(server, late);
    expect(save(server, snapshot).text).toContain("- new");
  });

  it("takes marks off code that can't have them, and keeps the code", () => {
    const { snapshot, state } = store("```\nlet a\n```");
    const server = load(state);
    const code = elementOf(server, "codeBlock", "let").get(0) as Y.XmlText;
    code.format(0, 3, { bold: {} });
    repairSharedDocument(fragmentOf(server), schema);
    expect(save(server, snapshot).text).toBe("```\nlet a\n```");
  });

  it("refuses content of a later release, and leaves it there", () => {
    const shared = new Y.Doc();
    fragmentOf(shared).insert(0, [element("fromLaterRelease")]);
    expect(() => repairSharedDocument(fragmentOf(shared), schema)).toThrow(
      expect.objectContaining({ reason: "unknown-content" }),
    );
    expect(fragmentOf(shared).length).toBe(1);
  });
});

describe("two secret sections with one id", () => {
  /** Two authors moved the section at once, and one then changed it. */
  function twice() {
    const { snapshot, state } = store(`One\n\n${FEAST_LINE}\n\nTwo`, [
      section(FEAST, "The duke did it."),
    ]);
    const [first, second] = [load(state), load(state)];
    const server = load(state);
    const move = (shared: Y.Doc, index: number, more: string) => {
      const fragment = fragmentOf(shared);
      const moved = (fragment.get(1) as Y.XmlElement).clone() as Y.XmlElement;
      fragment.delete(1, 1);
      fragment.insert(index, [moved]);
      const text = (moved.get(0) as Y.XmlElement).get(0) as Y.XmlText;
      text.insert(text.length, more);
    };
    move(first, 0, "");
    move(second, 2, " In the hall.");
    sync(server, first, second);
    return { snapshot, server };
  }

  it("is refused when the sections are read or written", () => {
    const { snapshot, server } = twice();
    expect(() => read(server)).toThrow(
      expect.objectContaining({ reason: "damaged" }),
    );
    const one = schema.nodes.restrictedSection!.createAndFill({ id: FEAST })!;
    const doc = schema.topNodeType.create(null, [one, one]);
    expect(() => serializeSections(doc, "", snapshot)).toThrow(
      expect.objectContaining({ reason: "damaged" }),
    );
  });

  it("keeps both bodies secret, and only the first under the id that was shared", () => {
    const { snapshot, server } = twice();
    const { changed, separated } = repairSharedDocument(
      fragmentOf(server),
      schema,
    );
    expect(changed).toBe(true);
    expect(separated).toEqual([
      { id: expect.stringMatching(/^[a-z0-9]{24}$/), copyOf: FEAST },
    ]);
    const { id } = separated[0]!;
    expect(save(server, snapshot)).toEqual({
      text: `${FEAST_LINE}\n\nOne\n\nTwo\n\n${sectionMarker(id)}`,
      sections: [
        section(FEAST, "The duke did it."),
        // Nobody was given the new section.
        section(id, "The duke did it. In the hall.", null),
      ],
    });
  });

  it("gets the same new id on two servers that hold different states", () => {
    const { server } = twice();
    const other = load(Y.encodeStateAsUpdate(server));
    fragmentOf(other).insert(0, [element("paragraph", new Y.XmlText("New"))]);
    const [one, two] = [server, other].map(
      (shared) => repairSharedDocument(fragmentOf(shared), schema).separated,
    );
    expect(two).toEqual(one);
    sync(server, other);
    expect(repairSharedDocument(fragmentOf(server), schema).changed).toBe(
      false,
    );
  });
});

describe("a secret section without an id that a marker can hold", () => {
  const broken = expect.objectContaining({ reason: "damaged" });

  function withId(id: string | null) {
    const { snapshot, state } = store(`One\n\n${FEAST_LINE}`, [
      section(FEAST, "The duke did it."),
    ]);
    const server = load(state);
    const secret = elementOf(server, "restrictedSection", "duke");
    if (id === null) secret.removeAttribute("id");
    else secret.setAttribute("id", id);
    return { snapshot, server };
  }

  it.each([null, "", "two words", "a -->\n<!-- b"])(
    "is refused when it is %j, and gets an id that nobody was given access to",
    (id) => {
      const { snapshot, server } = withId(id);
      const other = load(Y.encodeStateAsUpdate(server));
      expect(() => read(server)).toThrow(broken);
      const { separated } = repairSharedDocument(fragmentOf(server), schema);
      expect(separated).toEqual([
        { id: expect.stringMatching(/^[a-z0-9]{24}$/), copyOf: null },
      ]);
      expect(save(server, snapshot)).toEqual({
        text: `One\n\n${sectionMarker(separated[0]!.id)}`,
        sections: [section(separated[0]!.id, "The duke did it.", null)],
      });
      repairSharedDocument(fragmentOf(other), schema);
      expect(Y.encodeStateAsUpdate(other)).toEqual(
        Y.encodeStateAsUpdate(server),
      );
    },
  );

  it("gets the same new id when an undo takes that id away", () => {
    const { server } = withId("");
    const [first] = repairSharedDocument(fragmentOf(server), schema).separated;
    elementOf(server, "restrictedSection", "duke").removeAttribute("id");
    const [second] = repairSharedDocument(fragmentOf(server), schema).separated;
    expect(second).toEqual(first);
  });

  it("gets another id when a second section already has the one it would get", () => {
    const { server } = withId("");
    const copy = load(Y.encodeStateAsUpdate(server));
    const { id } = repairSharedDocument(fragmentOf(copy), schema).separated[0]!;
    const taken = element(
      "restrictedSection",
      element("paragraph", new Y.XmlText("Other")),
    );
    taken.setAttribute("id", id);
    fragmentOf(server).insert(0, [taken]);
    const { separated } = repairSharedDocument(fragmentOf(server), schema);
    expect(separated).toHaveLength(1);
    expect(separated[0]!.id).not.toBe(id);
    expect(() => read(server)).not.toThrow();
  });

  it("is never written with a marker that can't be read back", () => {
    const { snapshot } = withId(FEAST);
    const doc = schema.topNodeType.create(
      null,
      schema.nodes.restrictedSection!.createAndFill({ id: "" })!,
    );
    expect(() => serializeMarkdown(doc, snapshot)).toThrow(broken);
    expect(() => serializeSections(doc, "", snapshot)).toThrow(broken);
  });

  it("is dropped when it only stood for a section that was missing", () => {
    const { snapshot, state } = store("One");
    const server = load(state);
    fragmentOf(server).insert(0, [element("missingSection")]);
    expect(() => read(server)).toThrow(broken);
    repairSharedDocument(fragmentOf(server), schema);
    expect(save(server, snapshot).text).toBe("One");
  });
});

describe("a table cell with two paragraphs", () => {
  it("keeps the words of both, in one paragraph", () => {
    const { snapshot, state } = store("| a |\n| - |\n| one |\n\nEnd");
    const server = load(state);
    const words = new Y.XmlText("two ");
    words.insert(4, "bold", { bold: {} });
    const reference = element("reference");
    reference.setAttribute("target", "Kael");
    elementOf(server, "tableCell", "one").insert(1, [
      element("paragraph", words, reference),
    ]);
    const other = load(Y.encodeStateAsUpdate(server));
    expect(repairSharedDocument(fragmentOf(server), schema).changed).toBe(true);
    expect(save(server, snapshot).text).toContain(
      "| one two **bold**[[Kael]] |",
    );
    repairSharedDocument(fragmentOf(other), schema);
    expect(Y.encodeStateAsUpdate(other)).toEqual(Y.encodeStateAsUpdate(server));
  });

  /** A cell with "one" whose document has another paragraph beside it. */
  function cellWith(place: 0 | 1, ...added: Y.XmlText[]) {
    const { snapshot, state } = store("| a |\n| - |\n| one |\n\nEnd");
    const damaged = load(state);
    elementOf(damaged, "tableCell", "one").insert(place, [
      element("paragraph", ...added),
    ]);
    return { snapshot, state: Y.encodeStateAsUpdate(damaged) };
  }

  it.each<[string, 0 | 1, string[]]>([
    ["empty paragraph after the words", 1, []],
    ["empty paragraph before the words", 0, []],
    ["paragraph with an empty text after the words", 1, [""]],
    ["paragraph with an empty text before the words", 0, [""]],
  ])(
    "adds nothing for the %s, whatever two servers know of the words",
    (_, place, texts) => {
      const { snapshot, state } = cellWith(
        place,
        ...texts.map((text) => new Y.XmlText(text)),
      );
      const [one, two] = [load(state), load(state)];
      const paragraph = elementOf(two, "paragraph", "one");
      (paragraph.get(0) as Y.XmlText).insert(3, " more");
      repairSharedDocument(fragmentOf(one), schema);
      expect(save(one, snapshot).text).toContain("| one |");
      repairSharedDocument(fragmentOf(two), schema);
      sync(one, two);
      expect(repairSharedDocument(fragmentOf(one), schema).changed).toBe(false);
      expect(save(one, snapshot).text).toContain("| one more |");
    },
  );
});

it("returns the update that repairs another copy of the document", () => {
  const [, text, removals, repaired] = damages[0]!;
  const { snapshot, server } = merged(text, removals);
  const live = load(Y.encodeStateAsUpdate(server));
  const { update } = repairSharedDocument(fragmentOf(server), schema);
  elementOf(live, "paragraph", "Before").insert(1, [new Y.XmlText(" more")]);
  Y.applyUpdate(live, update!);
  expect(repairSharedDocument(fragmentOf(live), schema).changed).toBe(false);
  expect(save(live, snapshot).text).toBe(
    repaired.replace("Before", "Before more"),
  );
});

describe("an author's editor on a damaged document", () => {
  const editorText = (editor: Editor) => editor.state.doc.textContent;

  it("can't be opened in a way that would delete damaged content", () => {
    expect(
      () =>
        new Editor({
          extensions: [
            ...sharedDocumentExtensions(),
            Collaboration.configure({ document: new Y.Doc(), field: FIELD }),
          ],
        }),
    ).toThrow("onInvalidContent");
  });

  it("deletes nothing, waits for the repair, and then can be used", () => {
    const { state } = store("Before\n\n- one\n- two");
    const { editor, shared } = join(state);
    const [first, second] = [load(state), load(state)];
    removeElement(first, "listItem", "one");
    removeElement(second, "listItem", "two");
    sync(shared, first, second);
    expect(editor.isEditable).toBe(false);
    expect(fragmentOf(shared).toString()).toContain("<bulletlist");
    editor.commands.insertContentAt(1, "Lost? ");
    expect(editorText(editor)).not.toContain("Lost");

    const repaired = load(Y.encodeStateAsUpdate(shared));
    repairSharedDocument(fragmentOf(repaired), schema);
    sync(repaired, shared);
    expect(editor.isEditable).toBe(true);
    editor.commands.insertContentAt(1, "Now ");
    expect(editorText(editor)).toContain("Now Before");
    expect(read(shared).textContent).toBe("Now Before");
  });
});

describe("how much a shared document may hold", () => {
  const share = (text: string) => {
    const { doc } = parseMarkdown(schema, text);
    writeSharedDocument(fragmentOf(new Y.Doc()), doc);
  };

  it("fits 100,000 characters of dialogue in short lines", () => {
    const line = '"Wait for the tide."';
    share(Array.from({ length: 4_500 }, () => line).join("\n\n"));
  });

  it("fits a table of 330 rows and 10 columns", () => {
    const row = `|${" a salt road |".repeat(10)}`;
    share([row, `|${" --- |".repeat(10)}`, ...Array(329).fill(row)].join("\n"));
  });

  it("says that a text with more paragraphs has too many to be edited together", () => {
    expect(() => share(Array(6_001).fill("a").join("\n\n"))).toThrow(
      expect.objectContaining({
        reason: "too-complex",
        message:
          "The text has too many paragraphs, list items, or table cells to be edited together. Make it shorter to save it.",
      }),
    );
  });
});

describe("a document that is too large to convert", () => {
  const tooComplex = expect.objectContaining({
    name: "RichTextError",
    reason: "too-complex",
  });

  it("is refused before it is read, repaired or written", () => {
    const shared = new Y.Doc();
    const fragment = fragmentOf(shared);
    fragment.insert(
      0,
      Array.from({ length: SHARED_DOCUMENT_LIMITS.nodes + 1 }, () =>
        element("paragraph"),
      ),
    );
    expect(() => readSharedDocument(fragment, schema)).toThrow(tooComplex);
    expect(() => repairSharedDocument(fragment, schema)).toThrow(tooComplex);

    const doc = schema.topNodeType.create(
      null,
      Array.from({ length: SHARED_DOCUMENT_LIMITS.nodes + 1 }, () =>
        schema.nodes.paragraph!.create(),
      ),
    );
    const empty = new Y.Doc();
    expect(() => writeSharedDocument(fragmentOf(empty), doc)).toThrow(
      tooComplex,
    );
    expect(fragmentOf(empty).length).toBe(0);
  });

  it("is refused when its blocks are nested too deeply", () => {
    const shared = new Y.Doc();
    let nested = element("paragraph");
    for (let i = 0; i <= SHARED_DOCUMENT_LIMITS.depth; i++)
      nested = element("blockquote", nested);
    fragmentOf(shared).insert(0, [nested]);
    expect(() => read(shared)).toThrow(tooComplex);
  });
});
