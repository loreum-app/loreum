import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { countWords } from "./word-count";

describe("countWords", () => {
  it("counts nothing in empty or missing text", () => {
    assert.equal(countWords(""), 0);
    assert.equal(countWords(null), 0);
    assert.equal(countWords("   \n\n  "), 0);
  });

  it("counts whitespace-separated words in plain prose", () => {
    assert.equal(countWords("The tide came in slowly."), 5);
  });

  it("ignores Markdown punctuation such as headings, emphasis, quotes, and lists", () => {
    const text = "# Chapter one\n\n> She *ran*.\n\n- first\n- second\n\n---";
    // Chapter, one, She, ran, first, second.
    assert.equal(countWords(text), 6);
  });

  it("counts contractions and hyphenated words once", () => {
    assert.equal(countWords("Don't trust a well-known liar’s word."), 6);
  });

  it("counts a reference as the words it shows", () => {
    assert.equal(countWords("Ask [[Ilsa Vane]] first."), 4);
    assert.equal(countWords("Ask [[Ilsa Vane|her]] first."), 3);
    assert.equal(countWords("Sail to [[Location:Saltmere]]."), 3);
  });

  it("counts a link's text but not its destination", () => {
    assert.equal(countWords("See [the old map](https://example.com/map)."), 4);
    assert.equal(countWords("Visit https://example.com today."), 2);
  });

  it("counts each Han, Hiragana, or Katakana character as a word", () => {
    assert.equal(countWords("潮が満ちる"), 5);
    assert.equal(countWords("Mara said 你好."), 4);
  });

  it("does not count a link title, an image's destination, or an HTML tag", () => {
    assert.equal(countWords('A [map](/map.png "Old chart") here.'), 3);
    assert.equal(countWords("![Saltmere harbour](/img/harbour.png)"), 2);
    assert.equal(countWords("She <em>ran</em> home."), 3);
    assert.equal(countWords("if 3 <4 and 5> 2"), 3);
  });

  // The API counts the words on every scene save.
  for (const [label, text] of [
    ["link openings", "](".repeat(50_000)],
    ["tag openings", "<".repeat(100_000)],
    ["titled link openings", '](a "'.repeat(30_000)],
  ] as const) {
    it(`finishes quickly on text of many ${label}`, () => {
      const start = performance.now();
      countWords(text);
      assert.ok(performance.now() - start < 200);
    });
  }
});
