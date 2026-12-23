import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatFieldValue } from "./field-values";

describe("formatFieldValue", () => {
  it("reads a table as its row count", () => {
    const table = { type: "table" };
    const row = (id: string) => ({ id, cells: {} });
    assert.equal(formatFieldValue(table, [row("a")]), "1 row");
    assert.equal(formatFieldValue(table, [row("a"), row("b")]), "2 rows");
    assert.equal(formatFieldValue(table, []), "");
  });

  it("shows a number with thousands separators and its unit", () => {
    assert.equal(
      formatFieldValue({ type: "number", unit: "XP" }, 6500),
      "6,500 XP",
    );
  });

  it("shows a signed number with a true minus sign and a plus for zero", () => {
    assert.deepEqual(
      [1, 0, -1].map((n) =>
        formatFieldValue({ type: "number", format: "signed" }, n),
      ),
      ["+1", "+0", "\u22121"],
    );
  });

  it("shows a percentage stored as a fraction and a roll to beat", () => {
    assert.equal(
      formatFieldValue(
        { type: "number", format: "percent", decimals: 1 },
        0.18,
      ),
      "18.0%",
    );
    assert.equal(
      formatFieldValue({ type: "number", format: "target" }, 3),
      "3+",
    );
  });

  it("writes a one-symbol unit against the number and any other unit after a space", () => {
    assert.equal(
      formatFieldValue({ type: "number", unit: "\u2033" }, 6),
      "6\u2033",
    );
    assert.equal(
      formatFieldValue({ type: "number", unit: "m/s" }, 205),
      "205 m/s",
    );
  });

  it("shows a fixed number of decimals when the field sets them", () => {
    assert.equal(
      formatFieldValue({ type: "calculated", decimals: 2, unit: "s" }, 0.86),
      "0.86 s",
    );
    assert.equal(
      formatFieldValue({ type: "calculated", decimals: 1 }, 18.604),
      "18.6",
    );
  });

  it("shows a pool as its current value and maximum", () => {
    assert.equal(
      formatFieldValue({ type: "pool" }, { current: 31, max: 45 }),
      "31 / 45",
    );
    assert.equal(
      formatFieldValue({ type: "pool" }, { current: 2 }, 2),
      "2 / 2",
    );
    assert.equal(formatFieldValue({ type: "pool" }, { current: 2 }), "2");
  });

  it("ignores the 0.12 abilityModifier and signed options", () => {
    const legacy = { type: "number", abilityModifier: true, signed: true };
    assert.equal(formatFieldValue(legacy, 16), "16");
  });

  it("reads a number stored as text before values were typed", () => {
    assert.equal(
      formatFieldValue({ type: "number", unit: "gp" }, "47"),
      "47 gp",
    );
  });

  it("shows nothing for an empty value", () => {
    assert.equal(formatFieldValue({ type: "number" }, null), "");
  });
});
