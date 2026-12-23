import { describe, it, expect } from "vitest";
import type { FieldDefinition } from "@loreum/types";
import {
  changedFieldValues,
  fieldPlacement,
  fieldsPlacedIn,
  formatFieldValue,
  groupFieldsBySection,
  httpUrl,
  missingRequiredFields,
  readFieldValue,
  retiredFieldKeys,
  sheetSections,
} from "./field-values";

const ammo: FieldDefinition = {
  key: "ammo",
  label: "Ammo",
  type: "number",
  unit: "rounds",
  min: 0,
  max: 500,
  section: "Offense",
};

describe("readFieldValue", () => {
  it("reads number strings stored before values were typed as numbers", () => {
    expect(readFieldValue(ammo, "240")).toEqual({ value: 240, legacy: false });
    expect(readFieldValue(ammo, " 12.5 ")).toEqual({
      value: 12.5,
      legacy: false,
    });
  });

  it("keeps a stored value that is not a number as it is, marked legacy", () => {
    expect(readFieldValue(ammo, "lots")).toEqual({
      value: "lots",
      legacy: true,
    });
  });

  it("reads yes/no words as booleans and keeps anything else as stored", () => {
    const cloak = { type: "boolean" } as const;
    expect(readFieldValue(cloak, "true")).toEqual({
      value: true,
      legacy: false,
    });
    expect(readFieldValue(cloak, "No")).toEqual({
      value: false,
      legacy: false,
    });
    expect(readFieldValue(cloak, "sometimes")).toEqual({
      value: "sometimes",
      legacy: true,
    });
  });

  it("splits a comma-separated string into options for a multi-select field", () => {
    expect(readFieldValue({ type: "multi_select" }, "Common, Elvish")).toEqual({
      value: ["Common", "Elvish"],
      legacy: false,
    });
  });

  it("reads numbers and booleans stored in text fields as text", () => {
    expect(readFieldValue({ type: "text" }, 12)).toEqual({
      value: "12",
      legacy: false,
    });
  });

  it("treats a missing or empty value as no value", () => {
    expect(readFieldValue(ammo, undefined)).toEqual({
      value: null,
      legacy: false,
    });
    expect(readFieldValue({ type: "text" }, "")).toEqual({
      value: null,
      legacy: false,
    });
  });
});

describe("changedFieldValues", () => {
  const keys = ["ammo", "hull", "languages"];

  it("sends only fields the user changed, so untouched legacy values stay as stored", () => {
    const original = { ammo: "lots", hull: "Corvette" };
    const edited = { ammo: "lots", hull: "Frigate", retired: "x" };

    expect(changedFieldValues(keys, original, edited)).toEqual({
      hull: "Frigate",
    });
  });

  it("sends a cleared field as null so the API removes it", () => {
    const original = { hull: "Corvette", languages: ["Common"] };
    const edited = { hull: "", languages: [] };

    expect(changedFieldValues(keys, original, edited)).toEqual({
      hull: null,
      languages: null,
    });
  });

  it("sends nothing for a field that was empty and is still empty", () => {
    expect(changedFieldValues(keys, {}, { hull: "", ammo: null })).toEqual({});
  });
});

describe("formatFieldValue", () => {
  it("shows a number with its unit, read from a legacy string if need be", () => {
    expect(formatFieldValue(ammo, 1200)).toBe("1,200 rounds");
    expect(formatFieldValue(ammo, "240")).toBe("240 rounds");
  });

  it("shows booleans as Yes or No and lists joined by commas", () => {
    expect(formatFieldValue({ type: "boolean" }, false)).toBe("No");
    expect(formatFieldValue({ type: "multi_select" }, ["A", "B"])).toBe("A, B");
  });

  it("shows a value whose field is unknown as stored", () => {
    expect(formatFieldValue(undefined, "12")).toBe("12");
  });

  it("shows a number saved with the 0.12 ability score option as a plain number", () => {
    const strength = { type: "number" as const, abilityModifier: true };
    expect(formatFieldValue(strength, 16)).toBe("16");
  });

  it("shows a signed number with its sign, including zero and negatives", () => {
    const initiative = { type: "number" as const, format: "signed" as const };
    expect(
      [4, 0, -1, 1200, 2.5].map((n) => formatFieldValue(initiative, n)),
    ).toEqual(["+4", "+0", "\u22121", "+1,200", "+2.5"]);
  });

  it("puts the unit after a signed number", () => {
    const speedBonus = {
      type: "number" as const,
      format: "signed" as const,
      unit: "ft",
    };
    expect(formatFieldValue(speedBonus, -10)).toBe("\u221210 ft");
  });
});

describe("groupFieldsBySection", () => {
  it("puts unsectioned fields first, then sections in order of first appearance", () => {
    const hull: FieldDefinition = { key: "hull", label: "Hull", type: "text" };
    const shields: FieldDefinition = {
      key: "shields",
      label: "Shields",
      type: "number",
      section: "Defense",
    };
    const torpedoes: FieldDefinition = {
      key: "torpedoes",
      label: "Torpedoes",
      type: "number",
      section: "Offense",
    };

    expect(groupFieldsBySection([ammo, shields, hull, torpedoes])).toEqual([
      { name: null, fields: [hull] },
      { name: "Offense", fields: [ammo, torpedoes] },
      { name: "Defense", fields: [shields] },
    ]);
  });
});

describe("retiredFieldKeys", () => {
  it("lists stored keys with a value whose field left the schema", () => {
    expect(retiredFieldKeys([ammo], { ammo: 1, crew: "12", old: "" })).toEqual([
      "crew",
    ]);
  });
});

describe("missingRequiredFields", () => {
  it("names required fields without a value, ignoring yes/no fields", () => {
    const schema: FieldDefinition[] = [
      { ...ammo, required: true },
      { key: "hull", label: "Hull", type: "text", required: true },
      { key: "cloaked", label: "Cloak", type: "boolean", required: true },
    ];

    expect(missingRequiredFields(schema, { ammo: 0 })).toEqual(["Hull"]);
  });
});

describe("httpUrl", () => {
  it("returns an http or https address as the browser will read it", () => {
    expect(httpUrl("https://mira.example/about")).toBe(
      "https://mira.example/about",
    );
    expect(httpUrl("http://localhost:3000/x")).toBe("http://localhost:3000/x");
    expect(httpUrl("  HTTPS://Mira.Example/a b\t")).toBe(
      "https://mira.example/a%20b",
    );
  });

  it("returns null for script, data, and relative values stored before URLs were checked", () => {
    expect(httpUrl("javascript:alert(1)")).toBeNull();
    expect(httpUrl(" JavaScript:alert(1)")).toBeNull();
    expect(httpUrl("data:text/html,<b>x</b>")).toBeNull();
    expect(httpUrl("mira.example")).toBeNull();
    expect(httpUrl(42)).toBeNull();
  });
});

describe("fieldPlacement", () => {
  it("puts a field without a placement in the summary", () => {
    expect(fieldPlacement({})).toBe("summary");
  });

  it("puts a field on the sheet only when it says so", () => {
    expect(fieldPlacement({ placement: "sheet" })).toBe("sheet");
    expect(fieldPlacement({ placement: "summary" })).toBe("summary");
  });

  it("splits a schema into summary and sheet fields in schema order", () => {
    const schema: FieldDefinition[] = [
      { key: "class", label: "Class", type: "text" },
      {
        key: "strength",
        label: "Strength",
        type: "number",
        placement: "sheet",
      },
      { key: "player", label: "Player", type: "text", placement: "summary" },
      { key: "speed", label: "Speed", type: "number", placement: "sheet" },
    ];
    expect(fieldsPlacedIn(schema, "summary").map((f) => f.key)).toEqual([
      "class",
      "player",
    ]);
    expect(fieldsPlacedIn(schema, "sheet").map((f) => f.key)).toEqual([
      "strength",
      "speed",
    ]);
  });
});

describe("sheetSections", () => {
  it("keeps each section's field order and groups only neighbors that share a layout", () => {
    const schema: FieldDefinition[] = [
      { key: "notes", label: "Notes", type: "textarea" },
      { key: "luck", label: "Luck", type: "number" },
      {
        key: "shields",
        label: "Shields",
        type: "table",
        columns: [{ key: "name", label: "Name", type: "text" }],
        section: "Scores",
      },
      {
        key: "might",
        label: "Might",
        type: "number",
        display: "box",
        boxNote: "might_modifier",
        section: "Scores",
      },
      {
        key: "might_modifier",
        label: "Might modifier",
        type: "calculated",
        formula: "floor((might - 10) / 2)",
        section: "Scores",
      },
      {
        key: "grace",
        label: "Grace",
        type: "number",
        display: "box",
        section: "Scores",
      },
      {
        key: "wit",
        label: "Wit",
        type: "number",
        abilityModifier: true,
        section: "Scores",
      },
      { key: "armor", label: "Armor", type: "number", section: "Combat" },
      { key: "tactics", label: "Tactics", type: "textarea", section: "Combat" },
      {
        key: "attacks",
        label: "Attacks",
        type: "table",
        columns: [{ key: "name", label: "Name", type: "text" }],
        section: "Combat",
      },
      { key: "health", label: "Health", type: "pool", section: "Combat" },
      {
        key: "skills",
        label: "Skills",
        type: "multi_select",
        options: ["Climb", "Swim"],
        section: "Combat",
      },
    ];

    expect(
      sheetSections(schema).map((section) => ({
        name: section.name,
        runs: section.runs.map((run) => [
          run.layout,
          ...run.fields.map((f) => f.key),
        ]),
      })),
    ).toEqual([
      {
        name: null,
        runs: [
          ["block", "notes"],
          ["cells", "luck"],
        ],
      },
      {
        name: "Scores",
        runs: [
          ["table", "shields"],
          // The modifier shows inside Might's box, so the boxes stay together.
          ["boxes", "might", "grace"],
          // The 0.12 ability score option reads as a cell.
          ["cells", "wit"],
        ],
      },
      {
        name: "Combat",
        runs: [
          ["cells", "armor"],
          ["block", "tactics"],
          ["table", "attacks"],
          ["pools", "health"],
          ["cells", "skills"],
        ],
      },
    ]);
  });
});
