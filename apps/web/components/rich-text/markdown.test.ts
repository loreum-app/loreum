import { afterEach, describe, expect, it } from "vitest";
import { Editor, type JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { documentExtensions, richTextSchema } from "./schema";
import { loadMarkdown, parseMarkdown, serializeMarkdown } from "./markdown";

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
  const samples: Record<string, string> = {
    headings:
      "# One\n\n## Two\n\nSetext title\n============\n\n### Closed ###\n",
    "bullet lists with every marker and nesting":
      "- a\n- b\n  - nested\n    - deeper\n- c\n\n* star\n* list\n\n+ plus\n",
    "ordered lists with a start and a parenthesis":
      "3) three\n4) four\n\n1. one\n1. one again\n",
    "loose lists": "- first\n\n- second\n\n  with a second paragraph\n",
    emphasis:
      "Some _em_ and __strong__ and *em* **strong** ***both*** ~~gone~~ ~one~.",
    links:
      'A [link](https://a.example "Title"), <https://auto.example>, https://bare.example, and [a ref][r].\n\n[r]: https://r.example\n',
    "inline and fenced code":
      "Use `code` and ``a ` b``.\n\n```ts title=x\nconst a = [[NotRef]];\n```\n\n~~~\ntilde fence\n~~~\n\n    indented\n    code\n",
    blockquotes:
      "> one\nlazy continuation\n> > nested\n\n> - list in a quote\n",
    references:
      "See [[Ilsa Vane]], [[Ilsa Vane|her apprentice]], [[Location:Saltmere]], \\[[escaped]], `[[in code]]`, and [[ padded | label ]].",
    tables:
      "| Name | Role |\n|:--|--:|\n| [[Kael]] | *smith* |\n| short row |\n",
    "inline images":
      '![A caption](image:abc123)\n\nText with ![](https://x.example/a.png "t") and ![x](image:9) inline.',
    "hard and soft line breaks":
      "line one  \nline two\\\nline three\nsoft wrap",
    "raw HTML and entities":
      "<div>\nblock\n</div>\n\nText <b>bold</b> &amp; &copy; \\* \\_",
    footnotes: "Text[^1].\n\n[^1]: The note.\n",
    "task lists": "- [ ] todo\n- [x] done\n",
    "extra blank lines and edge whitespace":
      "\n\n  Para with leading spaces\n\n\n\nAfter a wide gap   \n\n",
    "Windows line endings": "One\r\n\r\n- a\r\n- b\r\n",
    "horizontal rules": "***\n\n---\n\n___",
    "an empty text": "",
    "a whitespace-only text": "   \n",
  };

  it.each(Object.entries(samples))(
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

  it("writes nothing for empty paragraphs", () => {
    expect(
      write([paragraph(), paragraph(text("Only this")), paragraph()]),
    ).toBe("Only this");
  });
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

  it.each<[string, string, string]>([
    ["a paragraph", "foo", "fooo"],
    ["a heading", "# foo", "# fooo"],
    ["bold text", "**foo**", "**fooo**"],
    ["a list item", "- foo\n- bar", "- fooo\n- bar"],
    ["a table cell", "| a |\n|---|\n| foo |", "| a    |\n| ---- |\n| fooo |"],
    ["a quote", "> foo", "> fooo"],
  ])(
    "typed at the end of %s is not written, with the text changed or not",
    (_, source, changed) => {
      for (const newline of ["\n", "\r\n"]) {
        const lines = (markdown: string) => markdown.replaceAll("\n", newline);
        const loaded = lines(`${source}\n\nEnd  \n`);
        const { editor, save } = open(loaded);
        editor.commands.setTextSelection(positionAfter(editor, "foo"));
        editor.commands.setHardBreak();
        expect(save()).toBe(loaded);

        editor.commands.insertContentAt(positionAfter(editor, "foo") - 1, "o");
        expect(save()).toBe(lines(`${changed}\n\nEnd  \n`));
        editor.destroy();
      }
    },
  );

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
      "*foo* \\\nbar",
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
    let state = 1;
    const random = (below: number) => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return (state >>> 16) % below;
    };
    for (let i = 0; i < 300; i++) {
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
