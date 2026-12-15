import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { referenceKey } from "./reference-key";

describe("referenceKey", () => {
  it("trims and collapses ASCII whitespace and lower-cases the name", () => {
    assert.equal(referenceKey(" \t\nIlsa \f\v\r Vane \n"), "ilsa vane");
  });

  // referenceKeySql() trims only these six characters with btrim, so a
  // no-break space must survive on both sides.
  it("keeps a no-break space at either end", () => {
    assert.equal(referenceKey(" Ilsa "), " ilsa ");
  });

  it("composes accents to NFC", () => {
    assert.equal(referenceKey("Café"), "café");
  });

  it("returns an empty key for a name of only whitespace", () => {
    assert.equal(referenceKey(" \t\n "), "");
  });

  it("finishes quickly on a name with a long inner run of spaces", () => {
    const name = `a${" ".repeat(100_000)}b`;
    const start = performance.now();
    assert.equal(referenceKey(name), "a b");
    assert.ok(performance.now() - start < 200);
  });
});
