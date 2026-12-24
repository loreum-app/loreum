import { describe, expect, it } from "vitest";
import { WrittenSize, type Block, type Inline } from "./manuscript";
import { linkMark, readScene } from "./markdown-blocks";

const read = (text: string, words: string[] = []) =>
  readScene({ text, words }, new WrittenSize());
const text = (value: string, formatting = {}): Inline => ({
  kind: "text",
  text: value,
  ...formatting,
});
const paragraph = (...content: Inline[]): Block => ({
  kind: "paragraph",
  content,
});

describe("readScene", () => {
  it("reads formatting inside formatting, with lines of one paragraph joined", () => {
    expect(read("One *two **three***\nfour ~~five~~ `six`.").blocks).toEqual([
      paragraph(
        text("One "),
        text("two ", { italic: true }),
        text("three", { italic: true, bold: true }),
        text(" four "),
        text("five", { strike: true }),
        text(" "),
        text("six", { code: true }),
        text("."),
      ),
    ]);
  });

  it("reads a carriage return written as a character code as a space", () => {
    expect(read("One&#13;two").blocks).toEqual([paragraph(text("One two"))]);
  });

  it("puts a link's words in its place without reading them as Markdown", () => {
    expect(
      read(`**${linkMark(0)}** and ${linkMark(1)}`, ["Mira", "*The* <b>"])
        .blocks,
    ).toEqual([
      paragraph(text("Mira", { bold: true }), text(" and *The* <b>")),
    ]);
  });

  it("keeps web and mail links and reads any other address as its words", () => {
    expect(
      read(
        "[a](https://example.com/x?a=1&b=2) [b](mailto:a@example.com) [c](javascript:alert(1)) [d](/projects/x) [e](file:///etc/passwd)",
      ).blocks,
    ).toEqual([
      paragraph(
        text("a", { href: "https://example.com/x?a=1&b=2" }),
        text(" "),
        text("b", { href: "mailto:a@example.com" }),
        text(" "),
        text("c"),
        text(" "),
        text("d"),
        text(" "),
        text("e"),
      ),
    ]);
  });

  it("escapes what a link may not hold, so Word can open the file", () => {
    const address = (url: string) => {
      const [block] = read(`[a](<${url}>)`).blocks;
      return block?.kind === "paragraph" && block.content[0];
    };

    expect(address("https://example.com/a|b[1]?c={d}^&e=50%#f#g")).toEqual(
      text("a", {
        href: "https://example.com/a%7Cb%5B1%5D?c=%7Bd%7D%5E&e=50%25#f%23g",
      }),
    );
    expect(address("http://[::1]:80/")).toEqual(
      text("a", { href: "http://[::1]/" }),
    );
    expect(address("mailto:a b@example.com")).toEqual(
      text("a", { href: "mailto:a%20b@example.com" }),
    );
  });

  it("names a world's picture by its id and leaves any other picture as its caption", () => {
    expect(
      read(
        "![The pier](image:abc123)\n\n![A crow](https://example.com/crow.png)\n\n![](https://example.com/dot.png)",
      ).blocks,
    ).toEqual([
      paragraph({ kind: "picture", id: "abc123", caption: "The pier" }),
      paragraph(text("A crow")),
    ]);
  });

  it("leaves out HTML comments and shows other HTML as it was typed", () => {
    expect(
      read(
        "Kept <!-- cut the next line? --> here<br>and <u>here</u>.\n\n<!-- a note\n\nto myself -->\n\n<div>A box</div>",
      ).blocks,
    ).toEqual([
      paragraph(
        text("Kept "),
        text(" here"),
        { kind: "break" },
        text("and "),
        text("<u>"),
        text("here"),
        text("</u>"),
        text("."),
      ),
      paragraph(text("<div>A box</div>")),
    ]);
  });

  it("reads notes in the order the text refers to them, and leaves out one it never does", () => {
    expect(
      read(
        "B[^b] then A[^a] then B[^b].\n\n[^a]: First *written*.\n[^b]: Second.\n[^c]: Unused.",
      ),
    ).toEqual({
      blocks: [
        paragraph(
          text("B"),
          { kind: "note", index: 0 },
          text(" then A"),
          { kind: "note", index: 1 },
          text(" then B"),
          { kind: "note", index: 0 },
          text("."),
        ),
      ],
      notes: [
        [paragraph(text("Second."))],
        [
          paragraph(
            text("First "),
            text("written", { italic: true }),
            text("."),
          ),
        ],
      ],
    });
  });

  it("reads lists with their first number and check boxes, quotes, code, and tables", () => {
    expect(
      read(
        "3. three\n   - [x] done\n\n> quoted\n\n```\na\n  b\n```\n\n| H | N |\n|:-:|--:|\n| x | 1 |\n\n***",
      ).blocks,
    ).toEqual([
      {
        kind: "list",
        ordered: true,
        start: 3,
        items: [
          [
            paragraph(text("three")),
            {
              kind: "list",
              ordered: false,
              start: 1,
              items: [[paragraph(text("☑ "), text("done"))]],
            },
          ],
        ],
      },
      { kind: "quote", blocks: [paragraph(text("quoted"))] },
      { kind: "code", text: "a\n  b" },
      {
        kind: "table",
        align: ["center", "right"],
        rows: [
          [[text("H")], [text("N")]],
          [[text("x")], [text("1")]],
        ],
      },
      { kind: "rule" },
    ]);
  });
});
