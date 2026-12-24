import { describe, it, expect } from "vitest";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { CreateEntityTypeDto } from "../entity-types/dto/create-entity-type.dto";
import {
  describeFields,
  UpsertFieldSchemaDto,
} from "../entity-field-schemas/field-schema";
import type { TemplateField } from "@loreum/types";
import {
  FIFTH_EDITION_CAMPAIGN,
  FIFTH_EDITION_CAMPAIGN_WITHOUT_QUESTS,
} from "./fifth-edition-campaign";
import { FANTASY_NOVEL } from "./fantasy-novel";
import { resolveFields } from "./templates.service";

/** Ids for every custom type a template creates, as applying it would. */
function placeholderIds(keys: string[]) {
  return new Map(keys.map((key) => [key, `id-of-${key}`]));
}

function problems(dto: object): string[] {
  return validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  }).flatMap((error) => JSON.stringify(error.constraints ?? error.children));
}

const TEMPLATES = [
  FIFTH_EDITION_CAMPAIGN,
  FIFTH_EDITION_CAMPAIGN_WITHOUT_QUESTS,
  FANTASY_NOVEL,
];

describe.each(TEMPLATES.map((t) => [t.key, t.version, t] as const))(
  "the %s template, version %d",
  (_key, _version, template) => {
    const typeIds = placeholderIds(template.customTypes.map((t) => t.key));

    it("defines custom types that pass the same checks as a request", () => {
      for (const type of template.customTypes) {
        const dto = plainToInstance(CreateEntityTypeDto, {
          name: type.name,
          description: type.description,
          icon: type.icon,
          color: type.color,
          fieldSchema: resolveFields(type.fields, typeIds),
        });
        expect({ type: type.name, problems: problems(dto) }).toEqual({
          type: type.name,
          problems: [],
        });
      }
    });

    it("defines built-in fields and kinds that pass the same checks as a request", () => {
      for (const [entityType, builtIn] of Object.entries(
        template.builtInTypes,
      )) {
        const dto = plainToInstance(UpsertFieldSchemaDto, {
          fieldSchema: resolveFields(builtIn.fields, typeIds),
          kinds: builtIn.kinds,
        });
        expect({ entityType, problems: problems(dto) }).toEqual({
          entityType,
          problems: [],
        });
        for (const field of builtIn.fields) {
          if (field.kind !== undefined) {
            expect(builtIn.kinds).toContain(field.kind);
          }
        }
      }
    });

    it("asks for first entities only of kinds the template defines", () => {
      for (const first of template.firstEntities) {
        if (first.kind === undefined) continue;
        expect(template.builtInTypes[first.type]?.kinds).toContain(first.kind);
      }
    });
  },
);

/** Each section of a list of fields once, with where its fields are shown. */
function sectionPlacements(fields: TemplateField[]) {
  const pairs = fields.map(
    (f) => `${f.section ?? "(none)"}: ${f.placement ?? "summary"}`,
  );
  return [...new Set(pairs)];
}

describe("the 5e campaign template's sheets", () => {
  it("shows a character's adventurer details in the summary and the rest of its sheet in the main column", () => {
    expect(
      sectionPlacements(FIFTH_EDITION_CAMPAIGN.builtInTypes.CHARACTER!.fields),
    ).toEqual([
      "Adventurer: summary",
      "Ability scores: sheet",
      "Combat: sheet",
      "Proficiencies: sheet",
      "Condition: sheet",
      "Spellcasting: sheet",
      "Wealth: sheet",
      "Features: sheet",
    ]);
  });

  it("shows a creature's details in the summary and its stat block, scores, traits, and actions on the sheet", () => {
    const creatures = FIFTH_EDITION_CAMPAIGN.customTypes.find(
      (t) => t.key === "creatures",
    )!;
    expect(sectionPlacements(creatures.fields)).toEqual([
      "Details: summary",
      "Stat block: sheet",
      "Ability scores: sheet",
      "Traits and actions: sheet",
    ]);
  });

  it("leaves every other type's fields in the summary", () => {
    const others = TEMPLATES.flatMap((template) => [
      ...Object.entries(template.builtInTypes)
        .filter(
          ([type]) => !(template.key === "5e-campaign" && type === "CHARACTER"),
        )
        .flatMap(([, builtIn]) => builtIn.fields),
      ...template.customTypes
        .filter(
          (t) => !(template.key === "5e-campaign" && t.key === "creatures"),
        )
        .flatMap((t) => t.fields),
    ]);
    expect(others.filter((f) => f.placement !== undefined)).toEqual([]);
  });
});

describe("resolveFields", () => {
  it("refuses a reference to a custom type the template has not created yet", () => {
    expect(() =>
      resolveFields(
        [
          {
            key: "quest",
            label: "Quest",
            type: "entity_ref",
            refersTo: { customType: "quests" },
          },
        ],
        new Map(),
      ),
    ).toThrow(
      'Template field "quest" refers to the custom type "quests", which the template doesn\'t create before it.',
    );
  });
});

describe("ability scores", () => {
  const abilities =
    FIFTH_EDITION_CAMPAIGN.builtInTypes.CHARACTER!.fields.filter(
      (f) => f.section === "Ability scores",
    );

  it("show their modifier, rounded down, with its sign", () => {
    const modifier = (strength: number) =>
      describeFields(abilities, { strength }).find(
        (f) => f.key === "strength_modifier",
      )?.display;
    expect([16, 9, 10].map(modifier)).toEqual(["+3", "\u22121", "+0"]);
  });
});

describe("the 5e character sheet's calculated values", () => {
  const fields = FIFTH_EDITION_CAMPAIGN.builtInTypes.CHARACTER!.fields;
  const shown = (values: Record<string, unknown>, key: string) =>
    describeFields(fields, values).find((f) => f.key === key)?.display;

  it("raise the proficiency bonus every four levels", () => {
    expect(
      [1, 4, 5, 17, 20].map((level) => shown({ level }, "proficiency_bonus")),
    ).toEqual(["+2", "+2", "+3", "+6", "+6"]);
  });

  it("base the spell save DC on the spellcasting ability's modifier", () => {
    // Level 1 (+2) with Intelligence 16 (+3), Wisdom 12 (+1), Charisma 8 (−1).
    const scores = { level: 1, intelligence: 16, wisdom: 12, charisma: 8 };
    expect(
      ["Intelligence", "Wisdom", "Charisma"].map((ability) =>
        shown({ ...scores, spellcasting_ability: ability }, "spell_save_dc"),
      ),
    ).toEqual(["13", "11", "9"]);
  });

  it("add proficiency to Passive Perception once for proficiency and again for expertise", () => {
    // Level 1 (+2) with Wisdom 14 (+2).
    const base = { level: 1, wisdom: 14 };
    expect([
      shown(base, "passive_perception"),
      shown(
        { ...base, skill_proficiencies: ["Perception"] },
        "passive_perception",
      ),
      shown(
        {
          ...base,
          skill_proficiencies: ["Perception"],
          skill_expertise: ["Perception"],
        },
        "passive_perception",
      ),
    ]).toEqual(["12", "14", "16"]);
  });
});
