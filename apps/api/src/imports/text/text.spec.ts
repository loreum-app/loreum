import { describe, expect, it } from "vitest";
import { HiddenParts } from "./hidden-parts";
import { htmlToMarkdown, keepCode } from "./html-to-markdown";

const clean = (html: string) => {
  const code = keepCode(html);
  const { text: open, leftOut } = htmlToMarkdown(code.text, {
    comment: (words) => `{hidden:${words.trim()}}`,
    picture: (source, caption) => `{picture:${source}|${caption}}`,
  });
  const text = code.restore(open);
  return leftOut.length ? { text, leftOut } : text;
};

describe("htmlToMarkdown", () => {
  it.each([
    [
      "marks",
      "a <b>bold </b>word, <i>slanted</i>, <del>gone</del>",
      "a **bold** word, *slanted*, ~~gone~~",
    ],
    [
      "line breaks and paragraphs",
      "<p>One<br>two<br></p><p>Three</p>",
      "One\\\ntwo\n\nThree",
    ],
    ["headings", "<h2>The <em>Dock</em></h2>text", "## The *Dock*\n\ntext"],
    [
      "lists",
      "<ul><li>One<ol><li>First</li><li>Second</li></ol></li><li>Two</li></ul>",
      "- One\n  1. First\n  2. Second\n- Two",
    ],
    [
      "tables",
      "<table><tr><th>Name</th><th>Role</th></tr><tr><td>Mara</td><td>Pilot | cook</td></tr></table>",
      "| Name | Role |\n| --- | --- |\n| Mara | Pilot \\| cook |",
    ],
    [
      "quotations",
      "<blockquote><p>One</p><p>Two</p></blockquote>",
      "> One\n>\n> Two",
    ],
    [
      "unknown elements, as typed",
      "Hello <captain name>!",
      "Hello &lt;captain name&gt;!",
    ],
    [
      "signs that aren't HTML",
      "5 < 6 and [[Mara]] & co",
      "5 < 6 and [[Mara]] & co",
    ],
    [
      "words of other elements",
      '<span style="color:red">red</span> <u>line</u>',
      "red line",
    ],
    [
      "code as it is",
      "`<b>` and\n```html\n<script>x</script>\n```\n<b>y</b>",
      "`<b>` and\n```html\n<script>x</script>\n```\n**y**",
    ],
    ["elements that never end", "<b>one <i>two", "**one *two***"],
  ])("turns %s into Markdown", (_what, html, markdown) => {
    expect(clean(html)).toBe(markdown);
  });

  it("keeps only web and mail addresses in links", () => {
    expect(
      clean(
        '<a href="https://example.com/a (b)">web</a> <a href="javascript:alert(1)">run</a> <a href=" JaVaScRiPt:x">run</a> <a href="data:text/html,x">data</a> <https://example.com>',
      ),
    ).toBe(
      "[web](https://example.com/a%20%28b%29) run run data <https://example.com>",
    );
  });

  it("leaves out scripts, styles, and frames with what they hold, and names them", () => {
    expect(
      clean(
        'a<script>alert("x")</script>b<style>p{}</style>c<iframe src="https://example.com"></iframe>d<svg onload="x"><g>e</g></svg>',
      ),
    ).toEqual({ text: "abcd", leftOut: ["script", "style", "iframe", "svg"] });
  });

  it("keeps the author's text after a script that never ends", () => {
    expect(clean("one <script> two")).toBe("one &lt;script&gt; two");
  });

  it("hands over comments and pictures", () => {
    expect(clean('a <!-- the plan --> b <img src="x.png" alt="Dock">')).toBe(
      "a {hidden:the plan} b {picture:x.png|Dock}",
    );
  });

  it("reads deeply nested elements in little time", () => {
    const started = performance.now();
    clean("<blockquote>".repeat(20_000) + "x");
    clean("<b><i>".repeat(20_000) + "x");
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

describe("HiddenParts", () => {
  it("puts each part's marker after the block that it was in", () => {
    const parts = new HiddenParts();
    const text = `One ${parts.hide("first")}line.\nSame block.\n\nNext.\n\n${parts.hide(`outer ${parts.hide("inner")}`)}`;
    const settled = parts.settle(text);
    const [first, second] = settled.sections;
    expect(settled.sections.map((s) => s.body)).toEqual([
      "first",
      "outer inner",
    ]);
    expect(first!.id).toMatch(/^[a-z0-9]{24}$/);
    expect(settled.text).toBe(
      `One line.\nSame block.\n\n<!-- loreum:section ${first!.id} -->\n\nNext.\n\n<!-- loreum:section ${second!.id} -->`,
    );
  });

  it("joins the parts past the most a record can have, and loses none", () => {
    const parts = new HiddenParts();
    const text = Array.from({ length: 95 }, (_, n) => parts.hide(`p${n}`)).join(
      "\n\n",
    );
    const { sections } = parts.settle(text);
    expect(sections).toHaveLength(90);
    expect(sections.at(-1)!.body).toBe(
      "p89\n\np90\n\np91\n\np92\n\np93\n\np94",
    );
  });
});
