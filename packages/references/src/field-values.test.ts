import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatFieldValue } from "./field-values";

describe("formatFieldValue", () => {
  it("shows a number with thousands separators and its unit", () => {
    assert.equal(
      formatFieldValue({ type: "number", unit: "XP" }, 6500),
      "6,500 XP",
    );
  });

  it("shows a signed number with its sign and an ability score with its modifier", () => {
    assert.equal(formatFieldValue({ type: "number", signed: true }, 1), "+1");
    assert.equal(
      formatFieldValue({ type: "number", abilityModifier: true }, 8),
      "8 (-1)",
    );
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
