import { describe, expect, it } from "vitest";
import { workTime } from "../../test/work-time";
import { HiddenParts, withoutHiddenWords } from "./hidden-parts";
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

/**
 * How many characters and list items `run` goes over in the built-in methods
 * that go over a whole text or list. A clock would also measure how busy the
 * computer is.
 */
function workOf(run: () => unknown): number {
  let work = 0;
  const undo: (() => void)[] = [];
  const count = (
    owner: object,
    names: string[],
    cost: (
      self: { length: number },
      args: unknown[],
      result: unknown,
    ) => number,
  ) => {
    for (const name of names) {
      const own = Object.getOwnPropertyDescriptor(owner, name)!;
      const method = own.value as (...args: unknown[]) => unknown;
      Object.defineProperty(owner, name, {
        ...own,
        value(this: { length: number }, ...args: unknown[]) {
          const result = method.apply(this, args);
          work += cost(this, args, result);
          return result;
        },
      });
      undo.push(() => Object.defineProperty(owner, name, own));
    }
  };
  count(String.prototype, ["replace", "replaceAll", "split"], (s) => s.length);
  count(String.prototype, ["indexOf"], (text, args, found) => {
    const from = (args[1] as number | undefined) ?? 0;
    return (found === -1 ? text.length : (found as number)) - from;
  });
  count(
    Array.prototype,
    ["concat", "join", "shift", "unshift"],
    (l) => l.length,
  );
  // What a spread and a loop take from a list.
  count(
    Object.getPrototypeOf([][Symbol.iterator]()) as object,
    ["next"],
    () => 1,
  );
  try {
    run();
  } finally {
    for (let at = 0; at < undo.length; at += 1) undo[at]!();
  }
  return work;
}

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

  it.each([
    ["the hidden attribute", "<div hidden>x</div>"],
    ["a class", '<span class="note spoiler">x</span>'],
    ["a class for the GM", '<p class="gm-only">x</p>'],
    ["a style", '<b style="color:red; display: none">x</b>'],
    ["an element in it with the same name", "<div hidden><div>x</div></div>"],
  ])("hides what an element holds that is hidden by %s", (_what, html) => {
    const text = clean(`a ${html} b`) as string;
    expect(text).toMatch(/\{hidden:(?:\*\*)?x(?:\*\*)?\}/);
    expect(text.replace(/\{[^}]*\}/g, "")).not.toContain("x");
  });

  it("hides all words of a hidden element, also after an element inside it ends", () => {
    expect(clean("<div hidden><div>one</div>two</div>three")).toBe(
      "{hidden:one\n\ntwo}\n\nthree",
    );
  });

  it("fills up the first row of a table to its widest one", () => {
    expect(
      clean("<table><tr><td>Mara<tr><td>Tam<td>Cook<tr><td>Ana</table>"),
    ).toBe("| Mara |  |\n| --- | --- |\n| Tam | Cook |\n| Ana |");
  });

  it("hides one cell of a table, and keeps the others", () => {
    expect(
      clean(
        "<table><tr><td>Mara</td><td class='secret'>A spy</td></tr></table>",
      ),
    ).toBe("| Mara | {hidden:A spy} |\n| --- | --- |");
  });

  it("keeps the words after a form that never ends once", () => {
    expect(clean("<div>a<form>b</div>c")).toBe("a&lt;form&gt;b\n\nc");
  });

  it("hides a text that is nested too deep to read, as it was typed", () => {
    const { text, isTooDeep } = htmlToMarkdown(`a${"<b>".repeat(70)}x`, {
      comment: (words) => `{${words}}`,
      picture: () => "",
    });
    expect(isTooDeep).toBe(true);
    expect(text).toBe(`{a${"&lt;b&gt;".repeat(70)}x}`);
  });

  it("reads text with many things like <name> that never end", () => {
    expect(clean("<captain> ".repeat(500))).toBe(
      "&lt;captain&gt; ".repeat(500).trim(),
    );
  });

  it.each<[string, (count: number) => string]>([
    ["nested elements", (n) => "<b>".repeat(n)],
    ["nested elements that end", (n) => "<b>".repeat(n) + "</b>".repeat(n)],
    ["nested unknown elements", (n) => "<x>".repeat(n)],
    ["cells in one row", (n) => `<table><tr>${"<td>a".repeat(n)}</table>`],
    [
      "hidden cells in one row",
      (n) => `<table><tr>${"<td hidden>a".repeat(n)}</table>`,
    ],
    [
      "rows under a wide one",
      (n) => `<table><tr>${"<td>a".repeat(n)}${"<tr><td>b".repeat(n)}</table>`,
    ],
    ["line breaks in one line", (n) => "a<br>".repeat(n)],
    ["forms that never end", (n) => "<div><form></div>".repeat(n)],
  ])("does no more than twice the work for twice as many %s", (_what, html) => {
    const once = workOf(() => clean(html(4_000)));
    const twice = workOf(() => clean(html(8_000)));
    // Work that grows with the square of the text would be four times as much.
    expect(twice / once).toBeLessThan(2.1);
  });
});

describe("htmlToMarkdown, by the work it takes", () => {
  // The count above doesn't see how often a pattern goes over a text.
  it.each([
    ["line breaks", "<br>".repeat(100_000)],
    ["line breaks before words", `${"<br>".repeat(100_000)}a`],
    ["typed line breaks", `${"\\\n".repeat(100_000)}<b>a`],
  ])("reads a long run of %s in little time", (_what, html) => {
    const before = workTime();
    clean(html);
    expect(workTime() - before).toBeLessThan(5_000);
  });
});

describe("withoutHiddenWords", () => {
  const shown = (words: string) =>
    withoutHiddenWords(words, (hidden) => `{${hidden}}`);

  it.each([
    ["a %%b%% c", "a {b} c"],
    ["a ||b c|| d", "a {b c} d"],
    ["a ||b\nc|| d", "a {b\nc} d"],
    ["a ||b | c|| d", "a {b | c} d"],
    ["a >!b!< c", "a {b} c"],
    ["| Ana | ||a spy|| |", "| Ana | {a spy} |"],
  ])("takes the hidden words out of %j", (words, text) => {
    expect(shown(words)).toBe(text);
  });

  it.each([
    "| a || b || c |",
    "a || b",
    "a || b\n\nc || d",
    "a \\||b\\|| c",
    "a >! b",
  ])("keeps %j", (words) => {
    expect(shown(words)).toBe(words);
  });

  it("reads megabytes of signs in little time", () => {
    const before = workTime();
    for (const sign of [">!", "||", "||a", "|||", "| ||", "||\n", "%%"]) {
      shown(sign.repeat(500_000));
    }
    expect(workTime() - before).toBeLessThan(5_000);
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
