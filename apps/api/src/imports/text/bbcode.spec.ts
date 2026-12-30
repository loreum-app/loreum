import { describe, expect, it } from "vitest";
import { workTime } from "../../test/work-time";
import { bbcodeToMarkdown } from "./bbcode";

const read = (source: string) =>
  bbcodeToMarkdown(source, {
    mention: (id, title) => `{${id}|${title}}`,
    picture: (id) => `{picture ${id}}`,
    secret: (id) => `{secret ${id}}`,
    hide: (words) => `{hidden: ${words}}`,
  });

describe("bbcodeToMarkdown", () => {
  it("hides a text whose tags are nested too deep, and loses none of it", () => {
    const { text, isTooDeep } = read(`[b]One[/b]${"[b]".repeat(70)}two`);
    expect(text).toMatch(/^\{hidden: [\s\S]*\}$/);
    expect(isTooDeep).toBe(true);
    expect(text).toContain("One");
    expect(text).toContain("two");
  });

  it.each([
    [
      "marks",
      "[b]Bold[/b], [i]slanted[/i], [u]lined[/u]",
      "**Bold**, *slanted*, lined",
    ],
    [
      "headings and paragraphs",
      "[h2]The Dock[/h2]\n[p]One[/p][p]Two[/p]",
      "## The Dock\n\nOne\n\nTwo",
    ],
    ["a heading with an anchor", "[h1|dock]The Dock[/h1]", "# The Dock"],
    ["line breaks", "One\nTwo\n\nThree", "One\\\nTwo\n\nThree"],
    [
      "lists",
      "[list]\n[*]One\n[*]Two\n[/list]\n[ol][li]First[/li][li]Second[/li][/ol]",
      "- One\n- Two\n\n1. First\n2. Second",
    ],
    [
      "tables",
      "[table][tr][th]Name[/th][th]Role[/th][/tr][tr][td]Mara[/td][td]Pilot[/td][/tr][/table]",
      "| Name | Role |\n| --- | --- |\n| Mara | Pilot |",
    ],
    [
      "links",
      "[url:https://example.com/a]here[/url] [url=javascript:alert(1)]there[/url]",
      "[here](https://example.com/a) there",
    ],
    [
      "mentions",
      "Ask @[Mara Quill](person:12-ab) first",
      "Ask {12-ab|Mara Quill} first",
    ],
    [
      "pictures and secrets",
      "[img:7|left|300] [secret:9-f]",
      "{picture 7} {secret 9-f}",
    ],
    [
      "layout",
      "[row][col][center]Left[/center][/col][col][size:20]Right[/size][/col][/row]",
      "Left\n\nRight",
    ],
    ["code", "[code][b]*x*[/b][/code]", "```\n[b]*x*[/b]\n```"],
    ["quotations", "[quote]Never sail alone.[/quote]", "> Never sail alone."],
    ["unknown tags", "[mood] is [sad]", "\\[mood\\] is \\[sad\\]"],
    [
      "signs that Markdown would read",
      "2 * 3\n# one\n- a_b _c_ <b>",
      "2 \\* 3\\\n\\# one\\\n\\- a_b \\_c\\_ &lt;b&gt;",
    ],
  ])("converts %s", (_what, source, expected) => {
    expect(read(source).text).toBe(expected);
  });

  it("hides spoilers and what only subscribers see, also inside each other", () => {
    expect(
      read(
        "Open. [spoiler]She is @[Tam](person:1).|Who is she?[/spoiler] [subcontainer:4]For [spoiler]us[/spoiler][/subcontainer]",
      ).text,
    ).toBe(
      "Open. {hidden: **Who is she?**\n\nShe is {1|Tam}.} {hidden: For {hidden: us}}",
    );
  });

  it("hides all that follows a spoiler without an end", () => {
    expect(read("Open. [spoiler]She is Tam.\n\nShe lies.").text).toBe(
      "Open. {hidden: She is Tam.\n\nShe lies.}",
    );
  });

  it("names the embedded things that it leaves out", () => {
    expect(read("Before [youtube:abc] after [map:3]")).toEqual({
      text: "Before  after",
      leftOut: ["youtube", "map"],
      isTooDeep: false,
    });
  });

  it("finds the end of a tag past brackets and tags in its value", () => {
    expect(read("[url:https://example.com/[b]x[/url] [url:a\nb]").text).toBe(
      "[x](https://example.com/[b) \\[url:a\\\nb\\]",
    );
  });

  it("reads a mention that follows an unfinished one", () => {
    expect(read("@[Ask @[Mara](person:1)").text).toBe("@\\[Ask {1|Mara}");
  });

  it("hides nothing for an end without a start, and pairs each end with its own tag", () => {
    expect(
      read("[/spoiler]a [spoiler]b[/subcontainer]c[/SPOILER] d").text,
    ).toBe("\\[/spoiler\\]a {hidden: b\\[/subcontainer\\]c} d");
  });

  it("leaves out the spaces and one line break around a block", () => {
    expect(read("a \t\n [p] b [/p] \nc").text).toBe("a\n\nb\n\nc");
  });

  it.each([
    ["unfinished tags", "[spoiler][b][quote]".repeat(20_000)],
    ["spaces", `a${" ".repeat(400_000)}b`],
    ["spaces and line breaks", " \n".repeat(200_000)],
    ["code that never ends", "[code]".repeat(100_000)],
    ["mentions that never end", "@[".repeat(200_000)],
    ["tags whose values never end", "[url:".repeat(100_000)],
    ["spoilers whose values never end", "[spoiler:".repeat(50_000)],
    ["spoilers with the wrong end", "[spoiler]a[/subcontainer]".repeat(20_000)],
  ])("reads a long run of %s in little time", (_what, source) => {
    const before = workTime();
    read(source);
    expect(workTime() - before).toBeLessThan(5_000);
  });
});
