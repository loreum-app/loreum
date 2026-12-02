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
});
