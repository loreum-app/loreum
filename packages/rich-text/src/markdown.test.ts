import { afterEach, describe, expect, it } from "vitest";
import { Editor, getSchema, type JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { documentExtensions, richTextSchema } from "./schema.js";
import {
  MARKDOWN_LIMITS,
  assertParseable,
  loadMarkdown,
  parseMarkdown,
  serializeMarkdown,
} from "./markdown.js";
import { FEAST, FEAST_LINE, markdownSamples, section } from "./test-samples.js";
import { randomNumbers } from "./test-shared.js";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

/** Loads Markdown the way the editor component does and returns a save function. */
function open(markdown: string) {
  editor = new Editor({ extensions: documentExtensions() });
  const snapshot = loadMarkdown(editor, markdown);
  return {
    editor,
    save: () => serializeMarkdown(editor!.state.doc, snapshot),
  };
}

/** The document position just after the first occurrence of `fragment`. */
function positionAfter(editor: Editor, fragment: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.isText && node.text!.includes(fragment)) {
      found = pos + node.text!.indexOf(fragment) + fragment.length;
    }
  });
  if (found === -1) throw new Error(`"${fragment}" is not in the document`);
  return found;
}

/** Markdown for a document built from JSON, with no source to preserve. */
function write(content: JSONContent[]): string {
  return serializeMarkdown(
    richTextSchema.nodeFromJSON({ type: "doc", content }),
  );
}

const paragraph = (...content: JSONContent[]): JSONContent => ({
  type: "paragraph",
  content,
});
const text = (value: string, ...marks: string[]): JSONContent => ({
  type: "text",
  text: value,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const reference = (
  target: string,
  label: string | null = null,
): JSONContent => ({
  type: "reference",
  attrs: { target, label },
});

describe("loading and saving unchanged Markdown", () => {
  it.each(Object.entries(markdownSamples))(
    "returns %s exactly as written",
    (_, source) => {
      expect(open(source).save()).toBe(source);
    },
  );
});

describe("saving after an edit", () => {
  it("rewrites only the edited block, in the document's own style", () => {
    const { editor, save } = open(
      "Intro with _style_.\n\n* first\n* second\n\n\nOutro   \n",
    );
    editor.commands.insertContentAt(positionAfter(editor, "."), " More");

    expect(save()).toBe(
      "Intro with _style_. More\n\n* first\n* second\n\n\nOutro   \n",
    );
  });

  it("writes an edited list with the bullet the document already uses", () => {
    const { editor, save } = open("* one\n* two\n\nAfter\n");
    editor.commands.insertContentAt(positionAfter(editor, "one"), " more");

    expect(save()).toBe("* one more\n* two\n\nAfter\n");
  });

  it("keeps Windows line endings in edited blocks", () => {
    const { editor, save } = open("One\r\n\r\n- a\r\n- b\r\n");
    editor.commands.insertContentAt(positionAfter(editor, "One"), " two");

    expect(save()).toBe("One two\r\n\r\n- a\r\n- b\r\n");
  });

  it.each([
    ["a line break in a paragraph", "One\r\ntwo\r\n", "One more\r\ntwo\r\n"],
    ["code", "```\r\nOne\r\ntwo\r\n```", "```\r\nOne more\r\ntwo\r\n```"],
    [
      "a task list in a quote",
      "> One\r\n>\r\n> - [ ] a\r\n> - [ ] b",
      "> One more\r\n>\r\n> - [ ] a\r\n> - [ ] b",
    ],
    [
      "two lists next to each other",
      "One\r\n\r\n- a\r\n\r\n* b",
      "One more\r\n\r\n- a\r\n\r\n* b",
    ],
  ])("keeps the Windows line endings of %s", (_, source, saved) => {
    const { editor, save } = open(source);
    editor.commands.insertContentAt(positionAfter(editor, "One"), " more");

    expect(save()).toBe(saved);
  });

  it.each([
    ["a quote", "> One\n>\n> - [ ] a\n> - [ ] b"],
    ["a list", "1. One\n\n   - [ ] a\n   - [ ] b\n     more"],
    ["a list in a quote", "> - One\n>\n>   - [ ] a\n>   - [ ] b"],
  ])(
    "writes a task list in %s without repeating the marks around it",
    (_, source) => {
      const { editor, save } = open(source);
      editor.commands.insertContentAt(positionAfter(editor, "One"), " more");

      expect(save()).toBe(source.replace("One", "One more"));
    },
  );

  it("writes a table that is kept as source once with Windows line endings", () => {
    const table = `${"|a".repeat(5000)}|\r\n${"|-".repeat(5000)}|\r\n|b|\r\n|c|\r\n|d|\r\n|e|`;
    const snapshot = parseMarkdown(
      richTextSchema,
      `One\r\n\r\n${table}`,
      null,
      {
        tables: true,
      },
    );
    expect(snapshot.doc.child(1).type.name).toBe("markdownBlock");
    expect(serializeMarkdown(snapshot.doc, { ...snapshot, blocks: [] })).toBe(
      `One\r\n\r\n${table}`,
    );
  });

  it("drops a deleted block and the blank lines around it", () => {
    const { editor, save } = open("First\n\nSecond\n\nThird");
    const end = positionAfter(editor, "Second");
    // The paragraph spans one position before and after its text.
    editor.commands.deleteRange({
      from: end - "Second".length - 1,
      to: end + 1,
    });

    expect(save()).toBe("First\n\nThird");
  });
});

describe("formatting that Markdown can't hold", () => {
  it.each<[string, JSONContent, string]>([
    [
      "struck text in front of a letter, next to bold text",
      paragraph(
        text("Important", "bold"),
        text(" text "),
        text("old.", "strike"),
        text("new"),
      ),
      "**Important** text old.new",
    ],
    [
      "struck text inside bold text",
      paragraph(
        text("Not ", "bold"),
        text("old.", "bold", "strike"),
        text("new", "bold"),
        text(" and "),
        text("fine", "italic"),
      ),
      "**Not old.new** and *fine*",
    ],
    [
      "one of two struck parts",
      paragraph(
        text("kept", "strike"),
        text(" "),
        text("c.", "strike"),
        text("d"),
      ),
      "~~kept~~ c.d",
    ],
  ])("is left out alone: %s", (_, block, written) => {
    expect(write([block])).toBe(written);
  });

  it("changes nothing in the other items of a list and cells of a table", () => {
    const struck = [text("old.", "strike"), text("new")];
    const item = (...content: JSONContent[]): JSONContent => ({
      type: "listItem",
      content: [paragraph(...content)],
    });
    const cell = (type: string, ...content: JSONContent[]): JSONContent => ({
      type,
      content: [paragraph(...content)],
    });
    expect(
      write([
        {
          type: "orderedList",
          attrs: { start: 9 },
          content: [item(text("a_b [c]", "bold")), item(...struck)],
        },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                cell("tableHeader", text("a_b [c]", "bold")),
                cell("tableHeader", ...struck),
              ],
            },
          ],
        },
      ]),
    ).toBe(
      "9. **a_b [c]**\n10. old.new\n\n| **a_b [c]** | old.new |\n| ----------- | ------- |",
    );
  });
});

describe("blocks right below each other in a list item", () => {
  const list = (type: string, start: number, ...content: JSONContent[]) => ({
    type,
    ...(type === "orderedList" ? { attrs: { start } } : {}),
    content: [{ type: "listItem", content }],
  });
  const nested = list("bulletList", 1, paragraph(text("inner")));
  const table: JSONContent = {
    type: "table",
    content: [
      {
        type: "tableRow",
        content: [{ type: "tableHeader", content: [paragraph(text("cell"))] }],
      },
    ],
  };
  const quote = { type: "blockquote", content: [paragraph(text("quoted"))] };
  const later = list("orderedList", 98, paragraph(text("later")));

  const item = (...blocks: JSONContent[]) =>
    list("bulletList", 1, paragraph(text("outer")), ...blocks);

  it.each<[string, JSONContent[], string]>([
    [
      "a table below a list",
      [nested, table],
      "- outer\n\n  - inner\n\n  | cell |\n  | ---- |",
    ],
    [
      "a table below a quote",
      [quote, table],
      "- outer\n\n  > quoted\n\n  | cell |\n  | ---- |",
    ],
    [
      "a quote below a quote",
      [quote, quote],
      "- outer\n\n  > quoted\n\n  > quoted",
    ],
    [
      "a paragraph below a list",
      [nested, paragraph(text("after"))],
      "- outer\n\n  - inner\n\n  after",
    ],
    [
      "a paragraph below a table",
      [table, paragraph(text("after"))],
      "- outer\n\n  | cell |\n  | ---- |\n\n  after",
    ],
    [
      "a list below two paragraphs",
      [paragraph(text("second")), nested],
      "- outer\n\n  second\n\n  - inner",
    ],
    [
      "a numbered list that starts at 98 below words",
      [later],
      "- outer\n\n  98. later",
    ],
    [
      "a numbered list that starts at 98 below a list",
      [nested, later],
      "- outer\n\n  - inner\n\n  98. later",
    ],
  ])("are read back as they were: %s", (_, blocks, markdown) => {
    const doc = richTextSchema.nodeFromJSON({
      type: "doc",
      content: [item(...blocks)],
    });
    const written = serializeMarkdown(doc);
    const read = parseMarkdown(richTextSchema, written).doc;
    const shape = (node: PMNode): unknown =>
      node.isTextblock
        ? [node.type.name, node.textContent]
        : [node.type.name, node.attrs.start, node.children.map(shape)];

    expect(written).toBe(markdown);
    expect(shape(read)).toEqual(shape(doc));
    expect(serializeMarkdown(read)).toBe(written);
  });

  it("spreads only the item that needs it, and leaves the words around it unescaped", () => {
    const words = "snake_case and 2 * 3";
    const inner = list("bulletList", 1, paragraph(text(words)), nested, table);
    const outer = list("bulletList", 1, paragraph(text(words)), inner);
    outer.content!.push({
      type: "listItem",
      content: [paragraph(text(words))],
    });
    const written = write([outer]);

    expect(written).toBe(
      `- ${words}\n  - ${words}\n\n    - inner\n\n    | cell |\n    | ---- |\n- ${words}`,
    );
    expect(serializeMarkdown(parseMarkdown(richTextSchema, written).doc)).toBe(
      written,
    );
  });

  it("keep an item that starts with a table as it is", () => {
    const markdown = "- a\n- | cell |\n  | ---- |\n  > quoted";
    const { doc } = parseMarkdown(richTextSchema, markdown);

    expect(serializeMarkdown(doc)).toBe(markdown);
  });

  it("stay without a blank line where none is needed", () => {
    const code = { type: "codeBlock", content: [text("x")] };
    const heading = {
      type: "heading",
      attrs: { level: 3 },
      content: [text("Title")],
    };

    expect(write([item(nested, code, heading, quote)])).toBe(
      "- outer\n  - inner\n  ```\n  x\n  ```\n  ### Title\n  > quoted",
    );
  });
});

describe("typing in a long text", () => {
  const many = (count: number, line: (i: number) => string, between = "\n") =>
    Array.from({ length: count }, (_, i) => line(i)).join(between);

  it.each<[string, string]>([
    [
      "a list of 2,000 items",
      many(2000, (i) => `- Item ${i} with **some** words`),
    ],
    [
      "a table of 500 rows",
      `| a | b | c |\n|---|---|---|\n${many(500, (i) => `| **Item** ${i} with | x | y |`)}`,
    ],
    [
      "1,000 paragraphs with two neighbouring lists",
      `${many(1000, (i) => `Item ${i} with _some_ words`, "\n\n")}\n\n- a\n\n* b\n\nEnd`,
    ],
  ])(
    "writes only the changed line of %s again",
    (_, source) => {
      const { editor, save } = open(source);
      const end = positionAfter(editor, " 7 with");
      editor.commands.insertContentAt(end, [
        text(" "),
        text("old.", "strike"),
        text("new"),
      ]);
      expect(save()).toContain(" 7 with old.new");

      const times = Array.from({ length: 5 }, () => {
        editor.commands.insertContentAt(end, "x");
        const start = performance.now();
        save();
        return performance.now() - start;
      });
      expect(save()).toContain(" 7 withxxxxx old.new");
      // It takes 5 to 25 ms, and took 400 to 2,200 when all was written again.
      expect(times.sort((a, b) => a - b)[2]).toBeLessThan(150);
    },
    60_000,
  );
});

describe("a line break", () => {
  const br = (...marks: string[]): JSONContent => ({
    type: "hardBreak",
    ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
  });
  const heading = (level: number, ...content: JSONContent[]): JSONContent => ({
    type: "heading",
    attrs: { level },
    content,
  });
  const list = (...content: JSONContent[]): JSONContent => ({
    type: "bulletList",
    content: [{ type: "listItem", content }],
  });
  const table = (...content: JSONContent[]): JSONContent => ({
    type: "table",
    content: [
      { type: "tableRow", content: [cell("tableHeader", text("a"))] },
      { type: "tableRow", content: [cell("tableCell", ...content)] },
    ],
  });
  const cell = (type: string, ...content: JSONContent[]) => ({
    type,
    content: [paragraph(...content)],
  });

  it("typed at the end of a paragraph is saved once words follow it", () => {
    const { editor, save } = open("One\n\nTwo");
    editor.commands.setTextSelection(positionAfter(editor, "One"));
    editor.commands.setHardBreak();
    expect(save()).toBe("One\n\nTwo");
    expect(editor.state.doc.firstChild!.lastChild!.type.name).toBe("hardBreak");

    editor.commands.insertContent("more");
    expect(save()).toBe("One\\\nmore\n\nTwo");
  });

  it("typed at the end of an unchanged paragraph leaves its Markdown alone", () => {
    const { editor, save } = open("One __two__\n\n***\n");
    editor.commands.setTextSelection(positionAfter(editor, "two"));
    editor.commands.setHardBreak();
    expect(save()).toBe("One __two__\n\n***\n");
  });

  it.each<[string, JSONContent, string]>([
    ["a paragraph", paragraph(text("foo"), br()), "foo"],
    ["a paragraph, twice", paragraph(text("foo"), br(), br()), "foo"],
    ["a heading", heading(1, text("foo"), br()), "# foo"],
    ["a small heading", heading(4, text("foo"), br()), "#### foo"],
    ["a list item", list(paragraph(text("foo"), br())), "- foo"],
    [
      "a quote",
      { type: "blockquote", content: [paragraph(text("foo"), br())] },
      "> foo",
    ],
    ["a table cell", table(text("b"), br()), "| a |\n| - |\n| b |"],
    ["bold text", paragraph(text("foo", "bold"), br("bold")), "**foo**"],
    [
      "bold and italic text",
      paragraph(text("foo", "bold", "italic"), br("bold", "italic")),
      "***foo***",
    ],
  ])("at the end of %s is not written", (_, block, written) => {
    expect(write([block])).toBe(written);
  });

  it.each<[string, JSONContent[], string]>([
    ["alone in a paragraph", [paragraph(br())], "One\n\nTwo"],
    [
      "alone in a quote",
      [{ type: "blockquote", content: [paragraph(br())] }],
      "One\n\n>\n\nTwo",
    ],
  ])("%s leaves no backslash", (_, blocks, written) => {
    expect(
      write([paragraph(text("One")), ...blocks, paragraph(text("Two"))]),
    ).toBe(written);
  });

  it.each<[string, JSONContent, string]>([
    [
      "at the end of bold text",
      paragraph(text("foo", "bold"), br("bold"), text("bar")),
      "**foo**\\\nbar",
    ],
    [
      "at the start of struck text",
      paragraph(text("foo"), br("strike"), text("bar", "strike")),
      "foo\\\n~~bar~~",
    ],
    [
      "after a space at the end of italic text",
      paragraph(text("foo ", "italic"), br("italic"), text("bar")),
      "*foo*\\\nbar",
    ],
    [
      "inside bold text",
      paragraph(text("foo", "bold"), br("bold"), text("bar", "bold")),
      "**foo\\\nbar**",
    ],
    ["at the start of a paragraph", paragraph(br(), text("foo")), "\\\nfoo"],
    [
      "in a large heading",
      heading(1, text("foo"), br(), text("bar")),
      "foo\\\nbar\n===",
    ],
    [
      "in a small heading, which is one line,",
      heading(3, text("foo"), br(), text("bar")),
      "### foo bar",
    ],
    [
      "in a table cell, which is one line,",
      table(br(), text("b "), br(), br(), text("c"), br()),
      "| a   |\n| --- |\n| b c |",
    ],
  ])("%s keeps the words on both sides", (_, block, written) => {
    expect(write([block])).toBe(written);
  });

  it("never changes the words around it, whatever they are", () => {
    const words = [
      "a",
      "foo ",
      " b",
      "- x",
      "1. y",
      "*",
      "_",
      "# h",
      ">",
      "|",
      "a.",
      "(q)",
      "==",
      "---",
      "&amp;",
      "[x]",
      "~",
      "+",
      "é",
      "www.a.b",
    ];
    const wrap = (content: JSONContent[]): JSONContent[] => [
      paragraph(...content),
      heading(1, ...content),
      heading(3, ...content),
      list(paragraph(...content)),
      { type: "blockquote", content: [paragraph(...content)] },
      table(...content),
    ];
    const wordsIn = (doc: PMNode) => doc.textContent.replace(/\s+/g, "");
    const random = randomNumbers(1);
    for (let i = 0; i < 1500; i++) {
      const content = Array.from({ length: 1 + random(6) }, () => {
        const marks = ["bold", "italic", "strike"].filter(() => !random(4));
        return random(3)
          ? text(words[random(words.length)]!, ...marks)
          : br(...marks);
      });
      const block = wrap(content)[random(6)]!;
      const written = write([block]);
      const doc = richTextSchema.nodeFromJSON({
        type: "doc",
        content: [block],
      });
      const read = parseMarkdown(richTextSchema, written).doc;
      expect(wordsIn(read), written).toBe(wordsIn(doc));
    }
  }, 30_000);

  it("before raw HTML that would start a block becomes a space", () => {
    expect(
      write([
        paragraph(text("foo"), br(), {
          type: "markdownInline",
          attrs: { source: "<div>" },
        }),
      ]),
    ).toBe("foo <div>");
  });

  it("becomes a space before raw HTML in two neighbouring lists as well", () => {
    const item = list(
      paragraph(text("foo"), br(), {
        type: "markdownInline",
        attrs: { source: "<div>" },
      }),
    );
    expect(write([item, item])).toBe("- foo <div>\n\n* foo <div>");
  });

  it.each(["[foo\\\n](/a)", "[\\\n](/a)", "One\n\n[\\\n](/a)"])(
    "at the end of a link is returned as written: %j",
    (source) => {
      expect(open(source).save()).toBe(source);
    },
  );
});

describe("writing new content", () => {
  it("writes bold text with a long run of inner spaces quickly", () => {
    const start = performance.now();
    write([paragraph(text(`a${" ".repeat(50_000)}b `, "bold"), text("c"))]);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("writes each kind of block and mark as Markdown", () => {
    expect(
      write([
        { type: "heading", attrs: { level: 2 }, content: [text("Origins")] },
        paragraph(
          text("Plain, "),
          text("bold", "bold"),
          text(", "),
          text("italic", "italic"),
          text(", "),
          text("struck", "strike"),
          text(", "),
          text("code", "code"),
          text(", and "),
          {
            type: "text",
            text: "a link",
            marks: [{ type: "link", attrs: { href: "https://example.com" } }],
          },
          text("."),
        ),
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                paragraph(text("one")),
                {
                  type: "orderedList",
                  content: [
                    { type: "listItem", content: [paragraph(text("nested"))] },
                  ],
                },
              ],
            },
          ],
        },
        { type: "blockquote", content: [paragraph(text("Said once."))] },
        {
          type: "codeBlock",
          attrs: { language: "ts" },
          content: [text("const x = 1;")],
        },
        { type: "horizontalRule" },
      ]),
    ).toBe(
      [
        "## Origins",
        "Plain, **bold**, *italic*, ~~struck~~, `code`, and [a link](https://example.com).",
        "- one\n  1. nested",
        "> Said once.",
        "```ts\nconst x = 1;\n```",
        "---",
      ].join("\n\n"),
    );
  });

  it("writes a reference as [[Target]], or [[Target|shown text]] with a label", () => {
    expect(
      write([
        paragraph(
          reference("Kael"),
          text(" trained "),
          reference("Ilsa Vane", "her apprentice"),
          text(" in "),
          { ...reference("Location:Saltmere"), marks: [{ type: "bold" }] },
          text("."),
        ),
      ]),
    ).toBe(
      "[[Kael]] trained [[Ilsa Vane|her apprentice]] in **[[Location:Saltmere]]**.",
    );
  });

  it("writes an uploaded image as ![caption](image:<id>)", () => {
    expect(
      write([
        paragraph({
          type: "image",
          attrs: { src: "image:abc123", alt: "The harbour at dusk" },
        }),
      ]),
    ).toBe("![The harbour at dusk](image:abc123)");
  });

  it("writes a table with its column alignment", () => {
    const cell = (type: string, value: string, align: string | null) => ({
      type,
      attrs: { align },
      content: [paragraph(text(value))],
    });
    expect(
      write([
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                cell("tableHeader", "Name", "left"),
                cell("tableHeader", "Age", "right"),
              ],
            },
            {
              type: "tableRow",
              content: [
                cell("tableCell", "Kael", "left"),
                cell("tableCell", "31", "right"),
              ],
            },
          ],
        },
      ]),
    ).toBe("| Name | Age |\n| :--- | --: |\n| Kael |  31 |");
  });

  it("leaves typed punctuation alone when Markdown would read it as text", () => {
    expect(write([paragraph(text("5 * 3 is 15, and snake_case stays."))])).toBe(
      "5 * 3 is 15, and snake_case stays.",
    );
  });

  it("escapes typed text that Markdown would otherwise read as formatting", () => {
    expect(write([paragraph(text("Not *emphasis* here"))])).toBe(
      "Not \\*emphasis\\* here",
    );
  });

  it("escapes typed brackets so they do not become a reference", () => {
    expect(write([paragraph(text("Write [[Name]] to link."))])).toBe(
      "Write \\[[Name]] to link.",
    );
  });

  it("moves spaces at the edge of bold outside the markers", () => {
    expect(write([paragraph(text("bold ", "bold"), text("then plain"))])).toBe(
      "**bold** then plain",
    );
  });

  it("keeps two neighbouring lists separate", () => {
    const list = (value: string): JSONContent => ({
      type: "bulletList",
      content: [{ type: "listItem", content: [paragraph(text(value))] }],
    });
    expect(write([list("a"), list("b")])).toBe("- a\n\n* b");
  });

  it.each(["bulletList", "orderedList"])(
    "keeps a paragraph above a nested %s that starts with an empty item",
    (type) => {
      const item = (...content: JSONContent[]) => ({
        type: "listItem",
        content,
      });
      const written = write([
        {
          type: "bulletList",
          content: [
            item(paragraph(text("one")), {
              type,
              content: [item(paragraph()), item(paragraph(text("two")))],
            }),
          ],
        },
      ]);
      const first = parseMarkdown(richTextSchema, written)
        .doc.child(0)
        .child(0);
      expect(first.toJSON().content).toEqual([
        paragraph(text("one")),
        expect.objectContaining({
          type,
          content: [
            expect.objectContaining({ content: [{ type: "paragraph" }] }),
            expect.objectContaining({ content: [paragraph(text("two"))] }),
          ],
        }),
      ]);
    },
  );

  it("writes nothing for empty paragraphs", () => {
    expect(
      write([paragraph(), paragraph(text("Only this")), paragraph()]),
    ).toBe("Only this");
  });
});

describe("parsing", () => {
  it("reads references, labels, escapes, and code the way the page renders them", () => {
    const { doc } = parseMarkdown(
      richTextSchema,
      "[[Kael]] and [[Ilsa Vane|her]], not \\[[escaped]] or `[[code]]`.",
    );
    expect(doc.toJSON()).toEqual({
      type: "doc",
      content: [
        paragraph(
          reference("Kael"),
          text(" and "),
          reference("Ilsa Vane", "her"),
          text(", not [[escaped]] or "),
          text("[[code]]", "code"),
          text("."),
        ),
      ],
    });
  });

  it("keeps Markdown it has no editor form for as a source block", () => {
    const { doc } = parseMarkdown(
      richTextSchema,
      "- [ ] todo\n\n<aside>note</aside>",
    );
    expect(doc.toJSON()).toEqual({
      type: "doc",
      content: [
        { type: "markdownBlock", attrs: { source: "- [ ] todo" } },
        { type: "markdownBlock", attrs: { source: "<aside>note</aside>" } },
      ],
    });
  });

  it("reads a document written fresh back as the same document", () => {
    const source =
      "# Title\n\nSome *em*, **strong**, `code`, [[Kael|him]], and [a](https://a.example).\n\n1. one\n   - two\n\n> quote\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n![cap](image:i1)";
    const { doc } = parseMarkdown(richTextSchema, source);
    const written = serializeMarkdown(doc);
    expect(parseMarkdown(richTextSchema, written).doc.eq(doc)).toBe(true);
  });
});

describe("a text with the characters that stand for references while it is parsed", () => {
  it.each([
    ["alone", "a \uE000 b \uE001 c"],
    ["like a placeholder", "a \uE0000\uE001 b"],
    ["beside a reference", "[[Kael]] \uE0000\uE001 [[Ilsa]]"],
    ["as character references", "[[Kael]] &#xE000;0&#57345; `&#xE000;`"],
    [
      "like a placeholder of the second choice",
      "[[Kael]] \uE000x0\uE001 \uE000&#120;0\uE001 \uE0000\uE001",
    ],
    ["in code and links", "`\uE0000\uE001` [a](/\uE0000\uE001) [[Kael]]"],
  ])("opens and saves unchanged: %s", (_, source) => {
    expect(open(source).save()).toBe(source);
  });

  it("keeps them, and shows each reference once, after an edit", () => {
    const { editor, save } = open("\uE0000\uE001 [[Kael]] rides");
    editor.commands.insertContentAt(positionAfter(editor, "rides"), " on");
    expect(save()).toBe("\uE0000\uE001 [[Kael]] rides on");
    expect(editor.getJSON().content![0]!.content).toEqual([
      { type: "text", text: "\uE0000\uE001 " },
      { type: "reference", attrs: { target: "Kael", label: null } },
      { type: "text", text: " rides on" },
    ]);
  });
});

describe("a very large text", () => {
  const cells = (count: number, cell: string) => `|${`${cell}|`.repeat(count)}`;

  it("keeps a table as written when its short rows would need too many cells", () => {
    const source = `${cells(25_000, "a")}\n${cells(25_000, "-")}\n${"|b|\n".repeat(12_000)}`;
    const start = performance.now();
    const snapshot = parseMarkdown(richTextSchema, source);
    expect(serializeMarkdown(snapshot.doc, snapshot)).toBe(source);
    expect(snapshot.doc.content.size).toBeLessThan(200_000);
    expect(performance.now() - start).toBeLessThan(10_000);
  });

  it("counts the cells of all tables of a text together", () => {
    const table = `${cells(200, "a")}\n${cells(200, "-")}\n${"|b|\n".repeat(60)}`;
    const { doc } = parseMarkdown(richTextSchema, `${table}\n${table}`);
    expect(doc.content.content.map(({ type }) => type.name)).toEqual([
      "table",
      "markdownBlock",
    ]);
    expect(doc.child(1).attrs.source).toBe(table.trimEnd());
  });

  it("still opens a long table as a table, with an empty cell for each one a row lacks", () => {
    const source = `| a | b | c |\n| - | - | - |\n${"| d | e | f |\n".repeat(499)}| g |`;
    const { doc } = parseMarkdown(richTextSchema, source);
    const table = doc.firstChild!;
    expect(table.type.name).toBe("table");
    expect(table.childCount).toBe(501);
    expect(table.lastChild!.childCount).toBe(3);
  });

  it("writes one wide row and many short ones without filling the short ones", () => {
    const cell = (type: string): JSONContent => ({
      type,
      content: [paragraph(text("a"))],
    });
    const written = write([
      {
        type: "table",
        content: [
          { type: "tableRow", content: [cell("tableHeader")] },
          { type: "tableRow", content: Array(2000).fill(cell("tableCell")) },
          ...Array<JSONContent>(2000).fill({
            type: "tableRow",
            content: [cell("tableCell")],
          }),
        ],
      },
    ]);
    const lines = written.split("\n");
    expect(lines).toHaveLength(2003);
    expect(lines.at(-1)).toBe("| a |");
    // The first row and the rule decide how many cells of a row are shown.
    expect(lines.slice(0, 3).map((line) => line.split("|").length - 2)).toEqual(
      [2000, 2000, 2000],
    );
  });

  it("writes a table with one very long cell without lining up the others", () => {
    const row = (type: string, value: string): JSONContent => ({
      type: "tableRow",
      content: [{ type, content: [paragraph(text(value))] }],
    });
    const long = "long ".repeat(2000).trim();
    expect(
      write([
        {
          type: "table",
          content: [
            row("tableHeader", long),
            ...Array<JSONContent>(100).fill(row("tableCell", "b")),
          ],
        },
      ]),
    ).toBe(`| ${long} |\n| --- |\n${Array(100).fill("| b |").join("\n")}`);
  });

  it("replaces thousands of short paragraphs without comparing each with every other", () => {
    const lines = (count: number, word: string) =>
      Array.from({ length: count }, (_, i) => `${word}${i}`).join("\n\n");
    const snapshot = parseMarkdown(richTextSchema, lines(10_000, "a"));
    const { doc } = parseMarkdown(richTextSchema, lines(10_000, "b"));
    const start = performance.now();
    expect(serializeMarkdown(doc, snapshot)).toBe(lines(10_000, "b"));
    expect(performance.now() - start).toBeLessThan(6000);
  }, 20_000);
});

describe("a text with more table cells than are shown as tables", () => {
  const { tablePipes } = MARKDOWN_LIMITS;
  const table = (pipes: number) =>
    `| a | b | c |\n| - | - | - |\n${Array.from({ length: Math.ceil(pipes / 4) }, (_, i) => `| d${i} | e | f |`).join("\n")}`;
  const types = (source: string, options?: { tables: boolean }) =>
    parseMarkdown(
      richTextSchema,
      source,
      null,
      options,
    ).doc.content.content.map(({ type }) => type.name);

  it("keeps every row as it was when a letter is typed in one", () => {
    // Each table is small enough to be shown as one by itself.
    const half = table(tablePipes * 0.6);
    const source = `Before *it*\n\n${half}\n\n${half}`;
    const { editor, save } = open(source);
    editor.commands.insertContentAt(positionAfter(editor, "d17 "), "x ");
    expect(save()).toBe(source.replace("| d17 ", "| d17 x "));
  });

  it("escapes only what the typed words need, never the rows", () => {
    const source = table(tablePipes);
    const { editor, save } = open(source);
    editor.commands.insertContentAt(positionAfter(editor, "d17 "), "*x* ");
    const saved = save();
    expect(saved).toBe(source.replace("| d17 ", "| d17 \\*x\\* "));
  });

  it("decides for the text and its sections together", () => {
    const schema = getSchema(documentExtensions({ sections: true }));
    const half = table(tablePipes / 2);
    const { doc, tables } = parseMarkdown(schema, `${half}\n\n${FEAST_LINE}`, [
      section(FEAST, half),
    ]);
    expect(tables).toBe(false);
    expect(doc.child(0).type.name).toBe("paragraph");
    expect(doc.child(1).child(0).type.name).toBe("paragraph");
  });

  it("reads the text as the caller says, so that an open document keeps its tables", () => {
    expect(types(table(100), { tables: false })).toEqual(["paragraph"]);
    expect(types(table(tablePipes))).toEqual(["paragraph"]);
    expect(types(table(tablePipes), { tables: true })).toEqual(["table"]);
    expect(() =>
      types(table(MARKDOWN_LIMITS.openTablePipes), { tables: true }),
    ).toThrow(expect.objectContaining({ reason: "too-complex" }));
  }, 30_000);
});

describe("checking that what is written can be opened again", () => {
  const { nesting, openTablePipes } = MARKDOWN_LIMITS;
  const check = (
    text: string,
    options?: { tables: boolean },
    bodies: string[] = [],
  ) =>
    assertParseable(
      text,
      bodies.map((body) => section(FEAST, body)),
      options,
    );
  const table = `| a |\n| - |\n${"| b |\n".repeat(openTablePipes / 2)}`;

  it("says that the tables are too large for a document with tables", () => {
    const tooManyCells = expect.objectContaining({
      reason: "too-complex",
      message: "The tables have too many cells",
    });
    expect(() => check(table, { tables: true })).toThrow(tooManyCells);
    expect(() => check("a", { tables: true }, [table])).toThrow(tooManyCells);
    expect(() => check(table, { tables: false })).not.toThrow();
  });

  it("says that a text or a section is nested too deeply", () => {
    const deep = `${">".repeat(nesting)}*a*`;
    const nestedTooDeeply = expect.objectContaining({
      reason: "too-complex",
      message: "The text is nested too deeply",
    });
    expect(() => check(deep)).toThrow(nestedTooDeeply);
    expect(() => check("a", undefined, [deep])).toThrow(nestedTooDeeply);
    expect(() => check(`${">".repeat(nesting)}a`)).not.toThrow();
  });
});

describe("a text that is nested very deeply", () => {
  const tooComplex = expect.objectContaining({
    name: "RichTextError",
    reason: "too-complex",
  });
  const parse = (source: string) => parseMarkdown(richTextSchema, source);
  const { nesting } = MARKDOWN_LIMITS;
  const indented = (depth: number) =>
    Array.from({ length: depth }, (_, i) => `${"  ".repeat(i)}- a`).join("\n");

  it.each<[string, (depth: number) => string]>([
    ["quotes", (depth) => `${">".repeat(depth)}a`],
    ["lists on one line", (depth) => `${"- ".repeat(depth)}a`],
    ["numbered lists on one line", (depth) => `${"1. ".repeat(depth)}a`],
    ["lists that end in a rule", (depth) => `${"+ ".repeat(depth)}- - -`],
    [
      "bold and italic text",
      (depth) => `${"*a **b ".repeat(depth / 2)}${"c** d*".repeat(depth / 2)}`,
    ],
    ["quotes inside a footnote", (depth) => `[^1]: ${">".repeat(depth - 1)}a`],
  ])(
    "opens up to the limit and is refused beyond it: %s",
    (_, nested) => {
      expect(() => parse(nested(nesting))).not.toThrow();
      expect(() => parse(nested(nesting + 2))).toThrow(tooComplex);
      const start = performance.now();
      expect(() => parse(nested(20_000))).toThrow(tooComplex);
      expect(performance.now() - start).toBeLessThan(3000);
    },
    30_000,
  );

  it.each([
    ["comments that never end", "a ", "<!-- "],
    ["declarations that never end", "a ", "<!A "],
    ["instructions that never end", "a ", "<? "],
    ["marks without partners", "", "*a_ "],
  ])(
    "is refused quickly when it has very many %s",
    (_, start, mark) => {
      const began = performance.now();
      expect(() => parse(start + mark.repeat(20_000))).toThrow(tooComplex);
      expect(performance.now() - began).toBeLessThan(1000);
      const some = start + mark.repeat(300);
      const snapshot = parse(some);
      expect(serializeMarkdown(snapshot.doc, snapshot)).toBe(some);
    },
    30_000,
  );

  it("agrees with what is written on how deep a text may be nested", () => {
    const { blockquote, doc, paragraph } = richTextSchema.nodes;
    const { bold, italic, strike, link } = richTextSchema.marks;
    const marks = [bold, italic, strike, link].map((type) =>
      type!.create(type === link ? { href: "/a" } : null),
    );
    for (let count = 0; count <= marks.length; count++)
      for (const depth of [nesting - count, nesting - count + 1]) {
        const words = richTextSchema.text("a", marks.slice(0, count));
        let block = paragraph!.create(null, words);
        for (let i = 0; i < depth; i++) block = blockquote!.create(null, block);
        const nested = doc!.create(null, block);
        if (depth + count > nesting)
          expect(() => serializeMarkdown(nested)).toThrow(tooComplex);
        else expect(parse(serializeMarkdown(nested)).doc.eq(nested)).toBe(true);
      }
  }, 30_000);

  it("is refused when only the indentation shows the depth", () => {
    expect(() => parse(indented(nesting + 1))).toThrow(tooComplex);
    expect(() =>
      parse(`${indented(150)}\n${"  ".repeat(150)}${"- ".repeat(100)}a`),
    ).toThrow(tooComplex);
  }, 30_000);

  it.each([
    ["a rule of many spaced dashes", "- ".repeat(202)],
    ["a rule of many stars in a quote", `> ${"* ".repeat(202)}`],
    ["a line of > in fenced code", `\`\`\`\n${">".repeat(201)}\n\`\`\``],
    ["a line of > in indented code", `    ${">".repeat(201)}`],
    ["a line of > in HTML", `<pre>\n${">".repeat(201)}\n</pre>`],
    [
      "nested stars in fenced code",
      `\`\`\`\n${"*a ".repeat(201)}${"b* ".repeat(201)}\n\`\`\``,
    ],
    ["many separate words in italics", "*a* ".repeat(500)],
    ["many stars that close nothing", "*a ".repeat(500)],
    [
      "many comments in fenced code",
      `\`\`\`\n${"<!-- ".repeat(20_000)}\n\`\`\``,
    ],
    ["many comments that end", "a <!-- b --> ".repeat(5000)],
    ["many brackets in code", `\`${"[".repeat(300)}${"]".repeat(300)}\``],
  ])("opens and saves %s", (_, source) => {
    const snapshot = parse(source);
    expect(serializeMarkdown(snapshot.doc, snapshot)).toBe(source);
  });

  it.each([
    [">", ">".repeat(300)],
    ["*", `${"*a ".repeat(201)}${"b* ".repeat(201)}c`],
    ["<!--", `a${" <!--".repeat(5000)}`],
  ])("can hold as many typed %s as someone likes", (_, typed) => {
    const doc = write([paragraph(text(typed))]);
    expect(parse(doc).doc.toJSON()).toEqual({
      type: "doc",
      content: [paragraph(text(typed))],
    });
  });

  it("is not written, because it could not be opened again", () => {
    const { blockquote, doc: top, paragraph } = richTextSchema.nodes;
    let block = paragraph!.create(null, richTextSchema.text("a"));
    for (let i = 0; i < 20_000; i++) block = blockquote!.create(null, block);
    const doc = top!.create(null, block);
    expect(() => serializeMarkdown(doc)).toThrow(tooComplex);
  });
});

describe("Spaces at the edges of a line", () => {
  const breakLine: JSONContent = { type: "hardBreak" };

  it.each([
    ["at the end", [text("The boat. ")], "The boat."],
    ["at the start", [text("  The boat.")], "The boat."],
    ["after bold words", [text("The "), text("boat ", "bold")], "The **boat**"],
    [
      "around a line break",
      [text("One "), breakLine, text(" two")],
      "One\\\ntwo",
    ],
    ["before a last line break", [text("One "), breakLine, text(" ")], "One"],
    ["in inline code", [text("a "), text("b ", "code")], "a `b `"],
  ])("are written without a code: %s", (_, line, markdown) => {
    expect(write([paragraph(...line)])).toBe(markdown);
  });

  it("leave nothing of a paragraph that has only spaces", () => {
    expect(
      write([
        paragraph(text("One")),
        paragraph(text("  ")),
        paragraph(text("Two")),
      ]),
    ).toBe("One\n\nTwo");
  });

  it("are left out of list items and table cells too", () => {
    const { editor, save } = open(
      "- One\n- Two\n\n| A | B |\n| - | - |\n| c | d |",
    );
    editor.commands.insertContentAt(positionAfter(editor, "Two"), " ");
    editor.commands.insertContentAt(positionAfter(editor, "c"), " ");

    expect(save()).toBe("- One\n- Two\n\n| A | B |\n| - | - |\n| c | d |");
  });
});
