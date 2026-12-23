import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CalculatedValues, FieldDefinition } from "@loreum/types";
import { formatFieldValue, isEmptyFieldValue } from "@/lib/field-values";
import { FieldSheet } from "./field-sheet";

function renderSheet(
  schema: FieldDefinition[],
  values: Record<string, unknown>,
  {
    calculated,
    showErrors = true,
    links = {},
  }: {
    calculated?: CalculatedValues;
    showErrors?: boolean;
    links?: Record<string, string>;
  } = {},
) {
  return render(
    <FieldSheet
      schema={schema}
      values={values}
      calculated={calculated}
      showErrors={showErrors}
      renderValue={(field) =>
        isEmptyFieldValue(values[field.key])
          ? null
          : formatFieldValue(field, values[field.key])
      }
      renderLink={(id) => links[id] ?? null}
    />,
  );
}

const ABILITIES = ["Strength", "Dexterity"];

/** A 5e ability score as a box with its calculated modifier as the note. */
const scores: FieldDefinition[] = ABILITIES.flatMap((label) => {
  const key = label.toLowerCase();
  return [
    {
      key,
      label,
      type: "number",
      display: "box",
      boxNote: `${key}_modifier`,
      section: "Ability scores",
    },
    {
      key: `${key}_modifier`,
      label: `${label} modifier`,
      type: "calculated",
      formula: `floor((${key} - 10) / 2)`,
      format: "signed",
      section: "Ability scores",
    },
  ] satisfies FieldDefinition[];
});

/** Each score box as [label, score, note]; a box without a note has "". */
function scoreBoxes(container: HTMLElement) {
  return [...container.querySelectorAll("dl > div")].map((box) => {
    const [score, note] = box.querySelectorAll("dd");
    return [
      box.querySelector("dt")?.textContent,
      score?.textContent,
      note?.textContent ?? "",
    ];
  });
}

describe("FieldSheet score boxes", () => {
  it("shows each score in a box with its calculated note, and not the note again as a cell", () => {
    const { container } = renderSheet(
      scores,
      { strength: 16, dexterity: 8 },
      {
        calculated: {
          strength_modifier: { value: 3, display: "+3" },
          dexterity_modifier: { value: -1, display: "−1" },
        },
      },
    );

    expect(scoreBoxes(container)).toEqual([
      ["Strength", "16", "+3"],
      ["Dexterity", "8", "−1"],
    ]);
    expect(screen.queryByText("Strength modifier")).not.toBeInTheDocument();
  });

  it("shows an empty score as a dash without a note", () => {
    const { container } = renderSheet(
      scores.slice(0, 2),
      {},
      {
        calculated: { strength_modifier: { value: null, display: "" } },
      },
    );

    expect(scoreBoxes(container)).toEqual([["Strength", "—Not filled in", ""]]);
  });

  it("shows a number saved with the 0.12 ability score option as a plain cell", () => {
    const { container } = renderSheet(
      [{ key: "might", label: "Might", type: "number", abilityModifier: true }],
      { might: 16 },
    );

    expect(scoreBoxes(container)).toEqual([["Might", "16", ""]]);
    expect(container.querySelector(".font-display")).toBeNull();
  });

  it("shows a roll to beat and a unit inside a box", () => {
    const { container } = renderSheet(
      [
        { key: "move", label: "M", type: "number", unit: "″", display: "box" },
        {
          key: "save",
          label: "Sv",
          type: "number",
          format: "target",
          display: "box",
        },
      ],
      { move: 6, save: 3 },
    );

    expect(scoreBoxes(container)).toEqual([
      ["M", "6″", ""],
      ["Sv", "3+", ""],
    ]);
  });
});

describe("FieldSheet pools", () => {
  it("shows a bar pool as a meter with its count", () => {
    renderSheet([{ key: "shields", label: "Shields", type: "pool" }], {
      shields: { current: 31, max: 45 },
    });

    const meter = screen.getByRole("meter", { name: "Shields" });
    expect(meter).toHaveAttribute("aria-valuenow", "31");
    expect(meter).toHaveAttribute("aria-valuemax", "45");
    expect(meter.parentElement).toHaveTextContent("31 / 45");
  });

  it("shows a pips pool as one tick box per point, filled up to the current value", () => {
    renderSheet(
      [{ key: "slots", label: "Spell slots", type: "pool", poolStyle: "pips" }],
      { slots: { current: 2, max: 3 } },
    );

    const pips = screen.getByRole("img", { name: "2 of 3" });
    const boxes = [...pips.children];
    expect(boxes).toHaveLength(3);
    expect(boxes.map((b) => b.className.includes("bg-signal"))).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("shows a count pool as text, with a calculated maximum", () => {
    const { container } = renderSheet(
      [
        {
          key: "health",
          label: "Health",
          type: "pool",
          poolStyle: "count",
          maxFormula: "stamina * 20",
        },
      ],
      { health: { current: 184000 } },
      {
        calculated: {
          health: { max: { value: 184000, display: "184,000" } },
        },
      },
    );

    expect(container.querySelector("dd")).toHaveTextContent(
      "184,000 / 184,000",
    );
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });
});

describe("FieldSheet tables", () => {
  const attacks: FieldDefinition = {
    key: "attacks",
    label: "Attacks",
    type: "table",
    placement: "sheet",
    columns: [
      { key: "name", label: "Name", type: "text" },
      { key: "damage", label: "Damage", type: "number" },
      {
        key: "cooldown",
        label: "Cooldown",
        type: "number",
        unit: "s",
        decimals: 2,
      },
      { key: "weapon", label: "Weapon", type: "entity_ref" },
      {
        key: "dps",
        label: "DPS",
        type: "calculated",
        formula: "damage / cooldown",
        decimals: 1,
      },
    ],
  };
  const values = {
    attacks: [
      {
        id: "r1",
        cells: { name: "Psi blades", damage: 16, cooldown: 0.86, weapon: "w1" },
      },
      { id: "r2", cells: { name: "Charge", damage: 8, weapon: "gone" } },
    ],
  };
  const calculated: CalculatedValues = {
    attacks: {
      rows: {
        r1: { dps: { value: 18.6, display: "18.6" } },
        r2: { dps: { value: null, display: "" } },
      },
    },
  };

  it("shows rows with formatted cells, links, and calculated cells", () => {
    renderSheet([attacks], values, { calculated, links: { w1: "Warp blade" } });

    const table = screen.getByRole("table", { name: "Attacks" });
    const rows = within(table)
      .getAllByRole("row")
      .map((row) =>
        [...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
      );
    expect(rows).toEqual([
      ["Name", "Damage", "Cooldown", "Weapon", "DPS"],
      ["Psi blades", "16", "0.86 s", "Warp blade", "18.6"],
      // A link to a deleted or hidden record reads as a dash.
      ["Charge", "8", "—Not filled in", "—Not filled in", "—Not filled in"],
    ]);
  });

  it("also lays each row out as a card for narrow screens", () => {
    renderSheet([attacks], values, { calculated, links: { w1: "Warp blade" } });

    const cards = within(screen.getByRole("list", { name: "Attacks" }))
      .getAllByRole("listitem")
      .map((card) => card.textContent);
    expect(cards[0]).toBe(
      "Psi bladesDamage16Cooldown0.86 sWeaponWarp bladeDPS18.6",
    );
  });

  it("says a table has no rows yet", () => {
    renderSheet([attacks], {});

    expect(screen.getByText("No rows yet.")).toBeInTheDocument();
  });
});

describe("FieldSheet calculated values", () => {
  const cargo: FieldDefinition[] = [
    {
      key: "cargo_per_crew",
      label: "Cargo per crew",
      type: "calculated",
      formula: "cargo / crew",
    },
  ];
  const failed: CalculatedValues = {
    cargo_per_crew: {
      value: null,
      display: "",
      error: "Crew is 0, so Cargo can't be divided by it.",
    },
  };

  it("shows a value that couldn't be computed as a dash with the reason in the workspace", () => {
    const { container } = renderSheet(cargo, {}, { calculated: failed });

    expect(
      screen.getByRole("img", {
        name: "Crew is 0, so Cargo can't be divided by it.",
      }),
    ).toBeInTheDocument();
    expect(container.querySelector("dd")).toHaveTextContent(
      "—Crew is 0, so Cargo can't be divided by it.",
    );
  });

  it("shows the same value as a dash alone on the wiki", () => {
    const { container } = renderSheet(
      cargo,
      {},
      {
        calculated: failed,
        showErrors: false,
      },
    );

    expect(container.querySelector("dd")).toHaveTextContent(/^—Not filled in$/);
  });
});

describe("FieldSheet cells and blocks", () => {
  it("shows short values as cells and long text as blocks under their label", () => {
    const { container } = renderSheet(
      [
        { key: "armor_class", label: "Armor class", type: "number" },
        { key: "bonus", label: "Initiative", type: "number", format: "signed" },
        { key: "damage", label: "Damage", type: "dice" },
        { key: "features", label: "Features", type: "textarea" },
      ],
      {
        armor_class: 15,
        bonus: 2,
        damage: "2d6+1",
        features: "Second Wind.\nAction Surge.",
      },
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
        ["Damage", "2d6+1"],
      ],
      [["Features", "Second Wind.\nAction Surge."]],
    ]);
    expect(screen.getByText(/Second Wind/).className).toContain(
      "whitespace-pre-line",
    );
  });
});
