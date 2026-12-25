import { describe, expect, it } from "vitest";
import {
  excerptOf,
  foldText,
  isMistyped,
  marksInName,
  NAME_MATCH,
  nameMatch,
  parseQuery,
} from "./search-text";

const match = (name: string, query: string) =>
  nameMatch(parseQuery(name).nameKey, parseQuery(query));

/** The parts of a text that are marked. */
const marked = ({ text, marks }: ReturnType<typeof excerptOf>) =>
  marks.map(([start, end]) => text.slice(start, end));

describe("Reading a query", () => {
  it("ignores case and accents", () => {
    expect(foldText("ÉOWYN Łódź Straße ΆΘΗΝΑ")).toBe(
      "eowyn lodz strasse αθηνα",
    );
  });

  it("looks for a word of two letters as a whole word and a longer one as a beginning", () => {
    expect(parseQuery("of ilsa").words).toEqual([
      { text: "of", inText: "'of'" },
      { text: "ilsa", inText: "'ilsa':*" },
    ]);
  });

  it("looks for a single letter in names alone, and ignores it next to a word", () => {
    expect(parseQuery("k").words).toEqual([{ text: "k", inText: null }]);
    expect(parseQuery("k vane").words.map((word) => word.text)).toEqual([
      "vane",
    ]);
  });

  it("looks for neighbouring characters in a script without spaces", () => {
    expect(parseQuery("東京都").words).toEqual([
      { text: "東京都", inText: "'東京' & '京都'" },
    ]);
  });

  it("uses the first eight words of a long query", () => {
    const query = "one two three four five six seven eight nine ten";

    expect(parseQuery(query).words.at(-1)?.text).toBe("eight");
  });

  it("finds no words in punctuation, so nothing can reach the database as an operator", () => {
    expect(parseQuery("' & | ! :* () <->").words).toEqual([]);
  });
});

describe("Matching a name", () => {
  it.each([
    ["Kael", "whole"],
    ["Kael Storm", "start"],
    ["Old Kael", "wordStarts"],
    ["Mikael", "inside"],
  ] as const)("finds kael in %s as %s", (name, kind) => {
    expect(match(name, "kael")).toBe(NAME_MATCH[kind]);
  });

  it("matches a name with an apostrophe typed with or without it", () => {
    expect(match("O’Brien", "o'brien")).toBe(NAME_MATCH.whole);
    expect(match("O'Brien", "obrien")).toBe(NAME_MATCH.whole);
  });

  it("matches the words of a name in any order", () => {
    expect(match("Ilsa Vane", "vane ils")).toBe(NAME_MATCH.wordStarts);
  });
});

describe("Typing mistakes", () => {
  it.each([
    ["kale", "kael"],
    ["gandlf", "gandalf"],
    ["obsidain", "obsidian"],
    ["mournwud", "mournwood"],
  ])("takes %s for %s", (typed, word) => {
    expect(isMistyped(typed, word)).toBe(true);
  });

  it("takes the beginning of a word with a mistake for the word", () => {
    expect(isMistyped("morunw", "mournwood")).toBe(true);
  });

  it.each([
    ["ilsa", "vane"],
    ["kae", "kal"],
    ["storm", "steam"],
  ])("doesn't take %s for %s", (typed, word) => {
    expect(isMistyped(typed, word)).toBe(false);
  });
});

describe("Excerpts", () => {
  it("shows the text around the words and says where they are", () => {
    const text = `${"The road goes on. ".repeat(40)}Then Éowyn drew a silver key. ${"The road goes on. ".repeat(40)}`;

    const excerpt = excerptOf(text, ["eowyn", "silver"]);

    expect(marked(excerpt)).toEqual(["Éowyn", "silver"]);
    expect(excerpt.text.startsWith("…")).toBe(true);
    expect(excerpt.text.endsWith("…")).toBe(true);
    expect(excerpt.text.length).toBeLessThan(260);
  });

  it("chooses the place where the words are together", () => {
    const text = `A key. ${"Nothing here. ".repeat(40)}The silver key.`;

    expect(marked(excerptOf(text, ["silver", "key"]))).toEqual([
      "silver",
      "key",
    ]);
  });

  it("reads Markdown as plain text", () => {
    const text =
      "# The **Harbor**\n\nAsk [[Ilsa Vane|the master]] at [the dock](https://example.com/harbor).";

    expect(excerptOf(text, ["harbor"])).toEqual({
      text: "The Harbor Ask the master at the dock.",
      marks: [[4, 10]],
    });
  });

  it("marks only beginnings of words in text", () => {
    expect(marked(excerptOf("A rat in the pirate crate.", ["rat"]))).toEqual([
      "rat",
    ]);
  });

  it("marks the middle of a name when that is where the match is", () => {
    expect(marksInName("Mikael", ["kael"])).toEqual([[2, 6]]);
  });

  it("marks a name in reading order, and overlapping matches once, whatever the order of the words", () => {
    expect(marksInName("Ilsa Vane", ["vane", "ilsa"])).toEqual([
      [0, 4],
      [5, 9],
    ]);
    expect(marksInName("Mikael", ["kael", "mika"])).toEqual([[0, 6]]);
  });
});
