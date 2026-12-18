import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkFormulas,
  evaluateSheet,
  expectedRoll,
  formulaInputs,
  formulaLinkReads,
  parseFormula,
  type FormulaField,
  type LinkedRecord,
} from "./formula";
import { calculatedValues } from "./sheet-values";

/** The value of one calculated field of a record. */
function calc(
  fields: FormulaField[],
  values: Record<string, unknown>,
  key: string,
  links?: ReadonlyMap<string, LinkedRecord>,
) {
  return evaluateSheet(fields, values, { links }).fields.get(key);
}

function rounded(value: unknown, digits = 1) {
  assert.equal(typeof value, "number");
  return Number((value as number).toFixed(digits));
}

// ── Worked examples ──────────────────────────────────────────────────────

const starcraftAttacks: FormulaField = {
  key: "attacks",
  label: "Attacks",
  type: "table",
  columns: [
    { key: "name", label: "Name", type: "text" },
    { key: "damage", label: "Damage", type: "number" },
    { key: "hits", label: "Hits", type: "number" },
    { key: "cooldown", label: "Cooldown", type: "number" },
    {
      key: "dps",
      label: "DPS",
      type: "calculated",
      formula: "damage * hits / cooldown",
    },
  ],
};
const starcraftUnit: FormulaField[] = [
  starcraftAttacks,
  {
    key: "total_dps",
    label: "Total DPS",
    type: "calculated",
    formula: "sum(attacks.dps)",
  },
];

describe("StarCraft unit", () => {
  const zealot = {
    attacks: [
      {
        id: "r8k2",
        cells: { name: "Psi blades", damage: 8, hits: 2, cooldown: 0.86 },
      },
    ],
  };

  it("computes Psi blades DPS as 18.6 and totals it", () => {
    const results = evaluateSheet(starcraftUnit, zealot);
    assert.equal(
      rounded(results.rows.get("attacks")?.get("r8k2")?.get("dps")),
      18.6,
    );
    assert.equal(rounded(results.fields.get("total_dps")), 18.6);
  });

  it("shows a dash for DPS when the cooldown is blank, and leaves it out of the total", () => {
    const values = {
      attacks: [
        ...zealot.attacks,
        { id: "r9x1", cells: { name: "New attack", damage: 5, hits: 1 } },
      ],
    };
    const results = evaluateSheet(starcraftUnit, values);
    assert.equal(results.rows.get("attacks")?.get("r9x1")?.get("dps"), null);
    assert.equal(rounded(results.fields.get("total_dps")), 18.6);
  });

  it("names the divisor when a cooldown is 0", () => {
    const values = {
      attacks: [{ id: "r1", cells: { damage: 8, hits: 2, cooldown: 0 } }],
    };
    const results = evaluateSheet(starcraftUnit, values);
    assert.deepEqual(results.rows.get("attacks")?.get("r1")?.get("dps"), {
      error: "Cooldown is 0, so DPS can't be divided by it.",
    });
    assert.deepEqual(results.fields.get("total_dps"), {
      error: "Cooldown is 0, so DPS can't be divided by it.",
    });
  });
});

describe("Star Citizen ship", () => {
  const shipWeapons: FormulaField[] = [
    { key: "alpha_damage", label: "Alpha damage", type: "number" },
    { key: "fire_rate", label: "Fire rate", type: "number" },
    {
      key: "dps",
      label: "DPS",
      type: "calculated",
      formula: "alpha_damage * fire_rate / 60",
    },
  ];
  const ships: FormulaField[] = [
    {
      key: "hardpoints",
      label: "Hardpoints",
      type: "table",
      columns: [
        { key: "hardpoint", label: "Hardpoint", type: "text" },
        {
          key: "weapon",
          label: "Weapon",
          type: "entity_ref",
          entityTypeId: "ship-weapons",
        },
        { key: "dps", label: "DPS", type: "calculated", formula: "weapon.dps" },
      ],
    },
    {
      key: "total_dps",
      label: "Total DPS",
      type: "calculated",
      formula: "sum(hardpoints.dps)",
      decimals: 1,
    } as FormulaField,
  ];
  const gladius = {
    hardpoints: [
      { id: "nose", cells: { hardpoint: "Nose", weapon: "w1" } },
      { id: "left", cells: { hardpoint: "Left wing", weapon: "w1" } },
    ],
  };
  const massDriver: LinkedRecord = {
    fields: shipWeapons,
    values: { alpha_damage: 130, fire_rate: 400 },
  };

  it("computes a mass driver's DPS as 866.7", () => {
    assert.equal(
      rounded(
        calc(shipWeapons, massDriver.values as Record<string, unknown>, "dps"),
      ),
      866.7,
    );
  });

  it("totals the fitted weapons' DPS through their links", () => {
    const values = calculatedValues(ships, gladius, {
      links: new Map([["w1", massDriver]]),
    });
    assert.deepEqual(values.total_dps, {
      value: 1733.3333333333333,
      display: "1,733.3",
    });
  });

  it("reads a link to a missing or hidden record as empty", () => {
    const results = evaluateSheet(ships, gladius, { links: new Map() });
    assert.equal(results.rows.get("hardpoints")?.get("nose")?.get("dps"), null);
    assert.equal(results.fields.get("total_dps"), 0);
  });

  it("accepts a formula one link away and refuses one that reads a link of the linked record", () => {
    const linkedType = () => ({ name: "Ship weapons", fields: shipWeapons });
    assert.deepEqual(checkFormulas(ships, { linkedType }), []);

    const twoHops = () => ({
      name: "Ship weapons",
      fields: [
        { key: "maker", label: "Maker", type: "entity_ref", entityTypeId: "x" },
        {
          key: "rating",
          label: "Rating",
          type: "calculated",
          formula: "maker.rating",
        },
      ],
    });
    const reading: FormulaField[] = [
      { key: "weapon", label: "Weapon", type: "entity_ref", entityTypeId: "w" },
      {
        key: "rating",
        label: "Rating",
        type: "calculated",
        formula: "weapon.rating",
      },
    ];
    assert.deepEqual(checkFormulas(reading, { linkedType: twoHops }), [
      {
        key: "rating",
        label: "Rating",
        message:
          "Ship weapons › Rating reads another link, and formulas reach only one link away.",
      },
    ]);
  });
});

describe("reads through links", () => {
  it("refuses reading a linked total whose table column reads another link", () => {
    const loadouts: FormulaField[] = [
      {
        key: "mounts",
        label: "Mounts",
        type: "table",
        columns: [
          { key: "part", label: "Part", type: "entity_ref", entityTypeId: "p" },
          {
            key: "weight",
            label: "Weight",
            type: "calculated",
            formula: "part.weight",
          },
        ],
      },
      {
        key: "total_weight",
        label: "Total weight",
        type: "calculated",
        formula: "sum(mounts.weight)",
      },
    ];
    const reading: FormulaField[] = [
      {
        key: "loadout",
        label: "Loadout",
        type: "entity_ref",
        entityTypeId: "l",
      },
      {
        key: "weight",
        label: "Weight",
        type: "calculated",
        formula: "loadout.total_weight",
      },
    ];

    assert.deepEqual(
      checkFormulas(reading, {
        linkedType: () => ({ name: "Loadouts", fields: loadouts }),
      }),
      [
        {
          key: "weight",
          label: "Weight",
          message:
            "Loadouts › Total weight reads another link, and formulas reach only one link away.",
        },
      ],
    );
  });

  it("lists every read through a typed link with the formula that makes it", () => {
    const ships: FormulaField[] = [
      {
        key: "flagship",
        label: "Flagship",
        type: "entity_ref",
        entityTypeId: "s",
      },
      { key: "anything", label: "Anything", type: "entity_ref" },
      {
        key: "hardpoints",
        label: "Hardpoints",
        type: "table",
        columns: [
          {
            key: "weapon",
            label: "Weapon",
            type: "entity_ref",
            entityTypeId: "w",
          },
          {
            key: "dps",
            label: "DPS",
            type: "calculated",
            formula: "weapon.dps",
          },
        ],
      },
      {
        key: "escort_speed",
        label: "Escort speed",
        type: "calculated",
        formula: "flagship.speed + anything.speed",
      },
    ];

    assert.deepEqual(formulaLinkReads(ships), [
      { label: "Hardpoints › DPS", entityTypeId: "w", member: "dps" },
      { label: "Escort speed", entityTypeId: "s", member: "speed" },
    ]);
  });
});

describe("Warhammer 40,000 unit", () => {
  const weapons: FormulaField = {
    key: "weapons",
    label: "Weapons",
    type: "table",
    columns: [
      { key: "attacks", label: "A", type: "number" },
      { key: "skill", label: "BS/WS", type: "number" },
      { key: "damage", label: "D", type: "dice" },
      {
        key: "expected_hits",
        label: "Expected hits",
        type: "calculated",
        formula: "attacks * (7 - skill) / 6",
      },
      {
        key: "expected_damage",
        label: "Expected damage",
        type: "calculated",
        formula: "expected_hits * expected(damage)",
      },
    ],
  };
  const unit: FormulaField[] = [
    { key: "wounds", label: "Wounds", type: "number" },
    {
      key: "wounds_remaining",
      label: "Wounds remaining",
      type: "pool",
      maxFormula: "wounds",
    },
    weapons,
    {
      key: "expected_ranged_damage",
      label: "Expected ranged damage",
      type: "calculated",
      formula: "sum(weapons.expected_damage)",
    },
  ];
  const values = {
    wounds: 2,
    wounds_remaining: { current: 2 },
    weapons: [
      { id: "bolt", cells: { attacks: 2, skill: 3, damage: "1" } },
      { id: "las", cells: { attacks: 1, skill: 3, damage: "D6+1" } },
      { id: "ccw", cells: { attacks: 3, skill: 3, damage: "1" } },
    ],
  };

  it("computes expected hits per weapon", () => {
    const rows = evaluateSheet(unit, values).rows.get("weapons");
    assert.deepEqual(
      ["bolt", "las", "ccw"].map((id) =>
        rounded(rows?.get(id)?.get("expected_hits"), 2),
      ),
      [1.33, 0.67, 2],
    );
  });

  it("weights damage dice by their average roll", () => {
    // 1.33 + 0.67 * 4.5 + 2
    assert.equal(
      rounded(
        evaluateSheet(unit, values).fields.get("expected_ranged_damage"),
        2,
      ),
      6.33,
    );
  });

  it("computes a pool's maximum from its formula", () => {
    assert.deepEqual(calculatedValues(unit, values).wounds_remaining, {
      max: { value: 2, display: "2" },
    });
  });
});

describe("expected rolls", () => {
  it("averages dice with their modifier", () => {
    assert.deepEqual(
      ["D6+1", "2d6+1", "d8-1", "3"].map(expectedRoll),
      [4.5, 8, 3.5, 3],
    );
  });

  it("refuses text that isn't a dice expression", () => {
    assert.equal(expectedRoll("2d"), null);
    const fields: FormulaField[] = [
      {
        key: "avg",
        label: "Average",
        type: "calculated",
        formula: 'expected("lots")',
      },
    ];
    assert.deepEqual(calc(fields, {}, "avg"), {
      error: "“lots” isn't a dice expression such as 2d6+1.",
    });
  });

  it('reads expected("D6+1") as 4.5', () => {
    const fields: FormulaField[] = [
      {
        key: "avg",
        label: "Average",
        type: "calculated",
        formula: 'expected("D6+1")',
      },
    ];
    assert.equal(calc(fields, {}, "avg"), 4.5);
  });
});

describe("World of Warcraft character", () => {
  const fields: FormulaField[] = [
    { key: "stamina", label: "Stamina", type: "number" },
    {
      key: "health",
      label: "Health",
      type: "pool",
      maxFormula: "stamina * 20",
    },
    {
      key: "gear",
      label: "Gear",
      type: "table",
      columns: [{ key: "item_level", label: "Item level", type: "number" }],
    },
    {
      key: "item_level",
      label: "Item level",
      type: "calculated",
      formula: "round(average(gear.item_level))",
    },
  ];

  it("reads a full pool against its calculated maximum", () => {
    const results = evaluateSheet(fields, {
      stamina: 9200,
      health: { current: 184000 },
    });
    assert.equal(results.poolMax.get("health"), 184000);
  });

  it("averages item levels, skipping empty cells, and is empty with no gear", () => {
    const gear = [
      { id: "a", cells: { item_level: 610 } },
      { id: "b", cells: { item_level: 621 } },
      { id: "c", cells: {} },
    ];
    assert.equal(calc(fields, { gear }, "item_level"), 616);
    assert.equal(calc(fields, { gear: [] }, "item_level"), null);
  });
});

describe("fifth edition", () => {
  const abilities = ["strength", "wisdom", "intelligence", "charisma"];
  const fields: FormulaField[] = [
    { key: "level", label: "Level", type: "number" },
    ...abilities.flatMap((key): FormulaField[] => [
      { key, label: key, type: "number" },
      {
        key: `${key}_modifier`,
        label: `${key} modifier`,
        type: "calculated",
        formula: `floor((${key} - 10) / 2)`,
      },
    ]),
    {
      key: "proficiency_bonus",
      label: "Proficiency bonus",
      type: "calculated",
      formula: "ceil(level / 4) + 1",
    },
    {
      key: "spellcasting_ability",
      label: "Spellcasting ability",
      type: "select",
    },
    {
      key: "spell_save_dc",
      label: "Spell save DC",
      type: "calculated",
      formula:
        '8 + proficiency_bonus + if(spellcasting_ability = "Wisdom", wisdom_modifier, if(spellcasting_ability = "Charisma", charisma_modifier, intelligence_modifier))',
    },
    {
      key: "skill_proficiencies",
      label: "Skill proficiencies",
      type: "multi_select",
    },
    { key: "skill_expertise", label: "Skill expertise", type: "multi_select" },
    {
      key: "passive_perception",
      label: "Passive Perception",
      type: "calculated",
      formula:
        '10 + wisdom_modifier + if(has(skill_proficiencies, "Perception"), proficiency_bonus, 0) + if(has(skill_expertise, "Perception"), proficiency_bonus, 0)',
    },
  ];

  it("gives a 16 Strength a +3 modifier and an 8 a −1", () => {
    assert.equal(calc(fields, { strength: 16 }, "strength_modifier"), 3);
    assert.equal(calc(fields, { strength: 8 }, "strength_modifier"), -1);
    assert.deepEqual(
      calculatedValues(
        [{ ...fields[2]!, format: "signed" } as FormulaField, fields[1]!],
        { strength: 8 },
      ).strength_modifier,
      { value: -1, display: "−1" },
    );
  });

  it("raises the proficiency bonus every four levels", () => {
    assert.deepEqual(
      [1, 4, 5, 17, 20].map((level) =>
        calc(fields, { level }, "proficiency_bonus"),
      ),
      [2, 2, 3, 6, 6],
    );
  });

  it("uses the spellcasting ability's modifier for the spell save DC", () => {
    const scores = { level: 5, wisdom: 16, charisma: 14, intelligence: 10 };
    assert.deepEqual(
      ["Wisdom", "Charisma", "Intelligence"].map((ability) =>
        calc(
          fields,
          { ...scores, spellcasting_ability: ability },
          "spell_save_dc",
        ),
      ),
      [14, 13, 11],
    );
  });

  it("adds proficiency and expertise to passive Perception", () => {
    const base = { level: 5, wisdom: 14 };
    assert.deepEqual(
      [
        {},
        { skill_proficiencies: ["Perception"] },
        {
          skill_proficiencies: ["Perception"],
          skill_expertise: ["Perception"],
        },
      ].map((extra) =>
        calc(fields, { ...base, ...extra }, "passive_perception"),
      ),
      [12, 15, 18],
    );
  });
});

// ── Values ────────────────────────────────────────────────────────────────

describe("empty values", () => {
  const fields: FormulaField[] = [
    { key: "a", label: "A", type: "number" },
    { key: "b", label: "B", type: "number" },
    { key: "sum", label: "Sum", type: "calculated", formula: "a + b" },
    { key: "bigger", label: "Bigger", type: "calculated", formula: "a > b" },
    {
      key: "pick",
      label: "Pick",
      type: "calculated",
      formula: "if(a > b, 1, 2)",
    },
    {
      key: "zeroed",
      label: "Zeroed",
      type: "calculated",
      formula: "ifempty(a, 0) + b",
    },
  ];

  it("makes arithmetic, comparisons, and if conditions empty", () => {
    const results = evaluateSheet(fields, { b: 2 }).fields;
    assert.deepEqual(
      ["sum", "bigger", "pick", "zeroed"].map((key) => results.get(key)),
      [null, null, null, 2],
    );
  });

  it("shows an empty value as no text and no warning", () => {
    assert.deepEqual(calculatedValues(fields, {}).sum, {
      value: null,
      display: "",
    });
  });
});

describe("errors", () => {
  it("reports a legacy text value in a number field", () => {
    const fields: FormulaField[] = [
      { key: "cooldown", label: "Cooldown", type: "number" },
      {
        key: "rate",
        label: "Rate",
        type: "calculated",
        formula: "1 / cooldown",
      },
    ];
    assert.deepEqual(calculatedValues(fields, { cooldown: "fast" }).rate, {
      value: null,
      display: "",
      error: "Cooldown holds “fast”, which isn't a number.",
    });
  });

  it("names the dividend when it is a field", () => {
    const fields: FormulaField[] = [
      { key: "cargo", label: "Cargo", type: "number" },
      { key: "crew", label: "Crew", type: "number" },
      {
        key: "cargo_per_crew",
        label: "Cargo per crew",
        type: "calculated",
        formula: "cargo / crew",
      },
    ];
    assert.deepEqual(calc(fields, { cargo: 46, crew: 0 }, "cargo_per_crew"), {
      error: "Crew is 0, so Cargo can't be divided by it.",
    });
  });

  it("gives an error value for a stored formula that names a removed field or loops", () => {
    // Undo restores schemas without validation, so readers must not trust them.
    const fields: FormulaField[] = [
      { key: "dps", label: "DPS", type: "calculated", formula: "cooldown * 2" },
      { key: "a", label: "A", type: "calculated", formula: "b" },
      { key: "b", label: "B", type: "calculated", formula: "a" },
      { key: "broken", label: "Broken", type: "calculated", formula: "1 +" },
    ];
    const results = evaluateSheet(fields, {}).fields;
    assert.deepEqual(results.get("dps"), {
      error: "cooldown is not a field of this type.",
    });
    assert.deepEqual(results.get("a"), { error: "A uses itself." });
    assert.deepEqual(results.get("broken"), {
      error:
        "The formula for Broken can't be read: The formula ends too early.",
    });
  });
});

// ── Parsing and checking ──────────────────────────────────────────────────

describe("parseFormula", () => {
  it("refuses a formula over 500 characters", () => {
    assert.deepEqual(parseFormula(`1${" + 1".repeat(125)}`), {
      ok: false,
      error: "A formula can be at most 500 characters; this one has 501.",
    });
  });

  it("refuses nesting deeper than 32 levels", () => {
    assert.deepEqual(parseFormula(`${"(".repeat(33)}1${")".repeat(33)}`), {
      ok: false,
      error: "A formula can nest at most 32 levels deep.",
    });
    assert.equal(parseFormula(`${"(".repeat(31)}1${")".repeat(31)}`).ok, true);
    assert.equal(parseFormula(`${"-".repeat(40)}1`).ok, false);
  });

  it("reads code-like text as names, never as code", () => {
    const fields: FormulaField[] = [
      {
        key: "x",
        label: "X",
        type: "calculated",
        formula: "constructor + __proto__",
      },
    ];
    assert.deepEqual(checkFormulas(fields), [
      { key: "x", label: "X", message: "Unknown field: constructor." },
    ]);
    assert.deepEqual(calc(fields, {}, "x"), {
      error: "constructor is not a field of this type.",
    });
    assert.deepEqual(parseFormula("alert`1`"), {
      ok: false,
      error: "A formula can't contain “`”.",
    });
  });

  it("lists the fields a formula reads", () => {
    assert.deepEqual(formulaInputs("damage * hits / cooldown + hits"), [
      "damage",
      "hits",
      "cooldown",
    ]);
  });
});

describe("checkFormulas", () => {
  const unit: FormulaField[] = [
    { key: "cooldown", label: "Cooldown", type: "number" },
    { key: "damage", label: "Damage", type: "number" },
    { key: "psionics", label: "Psionics", type: "number", kind: "Protoss" },
  ];

  it("suggests the closest field for an unknown name", () => {
    assert.deepEqual(
      checkFormulas([
        ...unit,
        {
          key: "dps",
          label: "DPS",
          type: "calculated",
          formula: "damage / cooldwn",
        },
      ]),
      [
        {
          key: "dps",
          label: "DPS",
          message: "Unknown field: cooldwn. Did you mean Cooldown?",
        },
      ],
    );
  });

  it("names a cycle by its labels", () => {
    assert.deepEqual(
      checkFormulas([
        {
          key: "dps",
          label: "DPS",
          type: "calculated",
          formula: "attack_speed * 2",
        },
        {
          key: "attack_speed",
          label: "Attack speed",
          type: "calculated",
          formula: "dps / 2",
        },
      ]),
      [
        {
          key: "dps",
          label: "DPS",
          message: "DPS uses Attack speed, which uses DPS.",
          cycle: true,
        },
      ],
    );
  });

  it("refuses a field without a kind that reads a field of one kind", () => {
    assert.deepEqual(
      checkFormulas([
        ...unit,
        {
          key: "power",
          label: "Power",
          type: "calculated",
          formula: "psionics * 2",
        },
      ]),
      [
        {
          key: "power",
          label: "Power",
          message:
            'Psionics belongs to the kind "Protoss", so Power must belong to it too.',
        },
      ],
    );
  });

  it("refuses syntax errors, unknown functions, and wrong numbers of values", () => {
    const problems = checkFormulas([
      ...unit,
      { key: "a", label: "A", type: "calculated", formula: "damage *" },
      { key: "b", label: "B", type: "calculated", formula: "flor(damage)" },
      { key: "c", label: "C", type: "calculated", formula: "if(damage, 1)" },
    ]);
    assert.deepEqual(problems, [
      { key: "a", label: "A", message: "The formula ends too early." },
      {
        key: "b",
        label: "B",
        message: "Unknown function: flor. Did you mean floor?",
      },
      { key: "c", label: "C", message: "if takes 3 values, got 2." },
    ]);
  });

  it("checks pool maximums and their parts", () => {
    assert.deepEqual(
      checkFormulas([
        {
          key: "hit_points",
          label: "Hit points",
          type: "pool",
          maxFormula: "level * 8",
        },
        {
          key: "ratio",
          label: "Ratio",
          type: "calculated",
          formula: "hit_points / hit_points.maximum",
        },
      ]),
      [
        {
          key: "hit_points.max",
          label: "Hit points maximum",
          message: "Unknown field: level.",
        },
        {
          key: "ratio",
          label: "Ratio",
          message:
            "Hit points has only current and max, such as hit_points.max.",
        },
      ],
    );
  });

  it("refuses reading through a link whose type isn't known", () => {
    assert.deepEqual(
      checkFormulas([
        { key: "weapon", label: "Weapon", type: "entity_ref" },
        { key: "dps", label: "DPS", type: "calculated", formula: "weapon.dps" },
      ]),
      [
        {
          key: "dps",
          label: "DPS",
          message:
            "Weapon can link to any record, so its fields can't be read; choose the type it links to.",
        },
      ],
    );
  });
});
