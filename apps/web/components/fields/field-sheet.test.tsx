import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { FieldDefinition } from "@loreum/types";
import { formatFieldValue, isEmptyFieldValue } from "@/lib/field-values";
import { FieldSheet } from "./field-sheet";

const ABILITIES = [
  "Strength",
  "Dexterity",
  "Constitution",
  "Intelligence",
  "Wisdom",
  "Charisma",
];

const scores: FieldDefinition[] = ABILITIES.map((label) => ({
  key: label.toLowerCase(),
  label,
  type: "number",
  abilityModifier: true,
  section: "Ability scores",
}));

function renderSheet(
  schema: FieldDefinition[],
  values: Record<string, unknown>,
) {
  return render(
    <FieldSheet
      schema={schema}
      values={values}
      renderValue={(field) =>
        isEmptyFieldValue(values[field.key])
          ? null
          : formatFieldValue(field, values[field.key])
      }
    />,
  );
}

/** Each score box as [label, score, modifier]; a box without one has "". */
function scoreBoxes(container: HTMLElement) {
  return [...container.querySelectorAll("dl > div")].map((box) => {
    const [score, modifier] = box.querySelectorAll("dd");
    return [
      box.querySelector("dt")?.textContent,
      score?.textContent,
      modifier?.textContent ?? "",
    ];
  });
}

describe("FieldSheet", () => {
  it("shows the six ability scores as one row of boxes, each with its modifier", () => {
    const { container } = renderSheet(scores, {
      strength: 16,
      dexterity: 14,
      constitution: 13,
      intelligence: 12,
      wisdom: 10,
      charisma: 8,
    });

    expect(container.querySelectorAll("dl")).toHaveLength(1);
    expect(scoreBoxes(container)).toEqual([
      ["Strength", "16", "Modifier +3"],
      ["Dexterity", "14", "Modifier +2"],
      ["Constitution", "13", "Modifier +1"],
      ["Intelligence", "12", "Modifier +1"],
      ["Wisdom", "10", "Modifier +0"],
      ["Charisma", "8", "Modifier -1"],
    ]);
    expect(
      screen.getByRole("heading", { name: "Ability scores" }),
    ).toBeInTheDocument();
  });

  it("shows an empty score as a dash without a modifier", () => {
    const { container } = renderSheet(scores.slice(0, 2), { strength: 16 });

    expect(scoreBoxes(container)).toEqual([
      ["Strength", "16", "Modifier +3"],
      ["Dexterity", "—Not filled in", ""],
    ]);
  });

  it("shows other short values as cells and long text as blocks under their label", () => {
    const { container } = renderSheet(
      [
        { key: "armor_class", label: "Armor class", type: "number" },
        { key: "bonus", label: "Initiative", type: "number", format: "signed" },
        { key: "features", label: "Features", type: "textarea" },
      ],
      { armor_class: 15, bonus: 2, features: "Second Wind.\nAction Surge." },
    );

    const lists = [...container.querySelectorAll("dl")].map((list) =>
      [...list.querySelectorAll(":scope > div")].map((item) => [
        item.querySelector("dt")?.textContent,
        item.querySelector("dd")?.textContent,
      ]),
    );
    expect(lists).toEqual([
      [
        ["Armor class", "15"],
        ["Initiative", "+2"],
      ],
      [["Features", "Second Wind.\nAction Surge."]],
    ]);
    expect(screen.getByText(/Second Wind/).className).toContain(
      "whitespace-pre-line",
    );
  });
});
