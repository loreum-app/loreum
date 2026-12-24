import { afterEach, describe, expect, it } from "vitest";
import { Editor, type JSONContent } from "@tiptap/core";
import { documentExtensions, richTextSchema } from "./schema.js";
import { loadMarkdown, parseMarkdown, serializeMarkdown } from "./markdown.js";
import { markdownSamples } from "./test-samples.js";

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
