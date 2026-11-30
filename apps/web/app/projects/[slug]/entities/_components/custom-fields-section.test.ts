import { describe, it, expect } from "vitest";
import { changedCustomFields } from "./custom-fields-section";

describe("changedCustomFields", () => {
  const schemaKeys = ["eye_color", "height_cm", "languages"];

  it("sends only schema fields whose value changed, ignoring stored keys the schema no longer has", () => {
    const stored = { eye_color: "grey", height_cm: 172, retired_field: "" };
    const edited = { eye_color: "green", height_cm: 172, retired_field: "" };

    expect(changedCustomFields(schemaKeys, stored, edited)).toEqual({
      eye_color: "green",
    });
  });

  it("sends a cleared field as null so the API removes it", () => {
    const stored = { eye_color: "grey", languages: ["Common"] };
    const edited = { eye_color: "", languages: [] };

    expect(changedCustomFields(schemaKeys, stored, edited)).toEqual({
      eye_color: null,
      languages: null,
    });
  });
});
