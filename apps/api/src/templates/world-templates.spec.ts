import { describe, it, expect } from "vitest";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { CreateEntityTypeDto } from "../entity-types/dto/create-entity-type.dto";
import {
  describeFields,
  UpsertFieldSchemaDto,
} from "../entity-field-schemas/field-schema";
import type { TemplateField } from "@loreum/types";
import { FIFTH_EDITION_CAMPAIGN } from "./fifth-edition-campaign";
import { WORLD_TEMPLATES } from "./world-templates";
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

describe.each(WORLD_TEMPLATES.map((t) => [t.key, t] as const))(
  "the %s template",
  (_key, template) => {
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
      "Stat block: sheet",
      "Ability scores: sheet",
      "Details: summary",
      "Traits and actions: sheet",
    ]);
  });

  it("leaves every other type's fields in the summary", () => {
    const others = WORLD_TEMPLATES.flatMap((template) => [
      ...Object.entries(template.builtInTypes)
        .filter(
          ([type]) =>
            !(template === FIFTH_EDITION_CAMPAIGN && type === "CHARACTER"),
        )
        .flatMap(([, builtIn]) => builtIn.fields),
      ...template.customTypes
        .filter(
          (t) =>
            !(template === FIFTH_EDITION_CAMPAIGN && t.key === "creatures"),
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
  const strength = {
    key: "strength",
    label: "Strength",
    type: "number" as const,
    abilityModifier: true,
  };

  it("are shown with their modifier, rounded down", () => {
    expect(
      describeFields([strength], { strength: 16 }).map((f) => [
        f.display,
        f.modifier,
      ]),
    ).toEqual([["16 (+3)", 3]]);
    expect(
      [9, 10].map(
        (strengthScore) =>
          describeFields([strength], { strength: strengthScore })[0]?.display,
      ),
    ).toEqual(["9 (-1)", "10 (+0)"]);
  });
});
