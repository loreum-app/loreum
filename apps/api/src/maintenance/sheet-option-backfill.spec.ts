import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { backfillSheetOptions } from "./sheet-option-backfill";

/** Character fields shaped like the 0.12.1 5e campaign template's. */
const CHARACTER_FIELDS = [
  { key: "class", label: "Class", type: "text", section: "Adventurer" },
  {
    key: "strength",
    label: "Strength",
    type: "number",
    min: 1,
    max: 30,
    step: 1,
    abilityModifier: true,
    section: "Ability scores",
    placement: "sheet",
  },
  {
    key: "dexterity",
    label: "Dexterity",
    type: "number",
    min: 1,
    max: 30,
    step: 1,
    abilityModifier: true,
    section: "Ability scores",
    placement: "sheet",
  },
  {
    key: "initiative_bonus",
    label: "Initiative bonus",
    type: "number",
    step: 1,
    signed: true,
    section: "Combat",
    placement: "sheet",
  },
  {
    key: "hit_points_max",
    label: "Hit points max",
    type: "number",
    min: 0,
    step: 1,
    section: "Combat",
    placement: "sheet",
  },
];

const CONVERTED_CHARACTER_FIELDS = [
  { key: "class", label: "Class", type: "text", section: "Adventurer" },
  {
    key: "strength",
    label: "Strength",
    type: "number",
    min: 1,
    max: 30,
    step: 1,
    display: "box",
    boxNote: "strength_modifier",
    section: "Ability scores",
    placement: "sheet",
  },
  {
    key: "strength_modifier",
    label: "Strength modifier",
    type: "calculated",
    formula: "floor((strength - 10) / 2)",
    format: "signed",
    section: "Ability scores",
    placement: "sheet",
  },
  {
    key: "dexterity",
    label: "Dexterity",
    type: "number",
    min: 1,
    max: 30,
    step: 1,
    display: "box",
    boxNote: "dexterity_modifier",
    section: "Ability scores",
    placement: "sheet",
  },
  {
    key: "dexterity_modifier",
    label: "Dexterity modifier",
    type: "calculated",
    formula: "floor((dexterity - 10) / 2)",
    format: "signed",
    section: "Ability scores",
    placement: "sheet",
  },
  {
    key: "initiative_bonus",
    label: "Initiative bonus",
    type: "number",
    step: 1,
    format: "signed",
    section: "Combat",
    placement: "sheet",
  },
  {
    key: "hit_points_max",
    label: "Hit points max",
    type: "number",
    min: 0,
    step: 1,
    section: "Combat",
    placement: "sheet",
  },
];

const KAEL_VALUES = {
  class: "Fighter 3",
  strength: 16,
  dexterity: 8,
  initiative_bonus: 2,
  hit_points_max: 28,
};

/** Uses the words of the options as values and keys, but neither option. */
const CONTRACT_FIELDS = [
  {
    key: "status",
    label: "Status",
    type: "select",
    options: ["signed", "abilityModifier"],
  },
  { key: "signed", label: "Signed", type: "boolean" },
  { key: "bonus", label: "Bonus", type: "number", format: "signed" },
];

describe("backfillSheetOptions (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let owner: { cookie: string; csrfToken: string };
  let projectId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    owner = auth;
    const project = await prisma.project.create({
      data: { name: "Saltmere", slug: "saltmere", ownerId: auth.user.id },
    });
    projectId = project.id;
    await prisma.entityFieldSchema.create({
      data: {
        projectId,
        entityType: "CHARACTER",
        kinds: ["Player character", "NPC"],
        fieldSchema: CHARACTER_FIELDS,
      },
    });
    await prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Kael",
        slug: "kael",
        character: { create: { customFields: KAEL_VALUES } },
      },
    });
  });

  function as(method: "get" | "put", path: string) {
    return request(app.getHttpServer())
      [method](`/v1/projects/saltmere${path}`)
      .set("Cookie", owner.cookie)
      .set("x-csrf-token", owner.csrfToken);
  }

  function customType(slug: string, fieldSchema: object[]) {
    return prisma.itemType.create({
      data: { id: slug, projectId, name: slug, slug, fieldSchema },
    });
  }

  async function characterFields() {
    const row = await prisma.entityFieldSchema.findUniqueOrThrow({
      where: { projectId_entityType: { projectId, entityType: "CHARACTER" } },
    });
    return row.fieldSchema;
  }

  async function typeFields(id: string) {
    const row = await prisma.itemType.findUniqueOrThrow({ where: { id } });
    return row.fieldSchema;
  }

  /** Every row the conversion could write, with its last-update time. */
  async function everything() {
    return {
      schemas: await prisma.entityFieldSchema.findMany(),
      types: await prisma.itemType.findMany({ orderBy: { id: "asc" } }),
      characters: await prisma.character.findMany(),
      history: await prisma.ledgerEntry.count(),
    };
  }

  it("turns ability scores into boxes with a calculated modifier and signed numbers into the signed format", async () => {
    await customType("creatures", [
      {
        key: "might",
        label: "Might",
        type: "number",
        abilityModifier: true,
        kind: "Beast",
      },
    ]);

    const result = await backfillSheetOptions(prisma, { apply: true });

    expect(result).toEqual({
      schemas: 2,
      abilityScores: 3,
      signedNumbers: 1,
      unconverted: [],
    });
    expect(await characterFields()).toEqual(CONVERTED_CHARACTER_FIELDS);
    expect(await typeFields("creatures")).toEqual([
      {
        key: "might",
        label: "Might",
        type: "number",
        display: "box",
        boxNote: "might_modifier",
        kind: "Beast",
      },
      {
        key: "might_modifier",
        label: "Might modifier",
        type: "calculated",
        formula: "floor((might - 10) / 2)",
        format: "signed",
        kind: "Beast",
      },
    ]);
  });

  it("keeps stored values, shows their modifiers, and leaves a schema that can be saved", async () => {
    await backfillSheetOptions(prisma, { apply: true });

    const kael = await as("get", "/entities/kael").expect(200);
    await as("put", "/entity-schemas/CHARACTER")
      .send({ fieldSchema: await characterFields() })
      .expect(200);

    expect(kael.body.character.customFields).toEqual(KAEL_VALUES);
    expect(kael.body.calculated).toEqual({
      strength_modifier: { value: 3, display: "+3" },
      dexterity_modifier: { value: -1, display: "−1" },
    });
  });

  it("counts what it would convert in a dry run and writes nothing", async () => {
    const before = await everything();

    const result = await backfillSheetOptions(prisma, { apply: false });

    expect(result).toEqual({
      schemas: 1,
      abilityScores: 2,
      signedNumbers: 1,
      unconverted: [],
    });
    expect(await everything()).toEqual(before);
  });

  it("changes nothing when it runs again", async () => {
    await backfillSheetOptions(prisma, { apply: true });
    const before = await everything();

    const again = await backfillSheetOptions(prisma, { apply: true });

    expect(again).toEqual({
      schemas: 0,
      abilityScores: 0,
      signedNumbers: 0,
      unconverted: [],
    });
    expect(await everything()).toEqual(before);
  });

  it("leaves alone a schema that only has a choice, a field, or a format called signed", async () => {
    const type = await customType("contracts", CONTRACT_FIELDS);

    const result = await backfillSheetOptions(prisma, { apply: true });

    expect(result.schemas).toBe(1);
    expect(
      await prisma.itemType.findUniqueOrThrow({ where: { id: "contracts" } }),
    ).toEqual(type);
  });

  it("drops an option that is switched off without changing how the field shows", async () => {
    await customType("gear", [
      {
        key: "weight",
        label: "Weight",
        type: "number",
        signed: false,
        abilityModifier: false,
      },
    ]);

    await backfillSheetOptions(prisma, { apply: true });

    expect(await typeFields("gear")).toEqual([
      { key: "weight", label: "Weight", type: "number" },
    ]);
  });

  it("gives the modifier another key when a field already has the usual one", async () => {
    await customType("creatures", [
      { key: "might", label: "Might", type: "number", abilityModifier: true },
      { key: "might_modifier", label: "House rule", type: "text" },
    ]);

    await backfillSheetOptions(prisma, { apply: true });

    expect(await typeFields("creatures")).toEqual([
      {
        key: "might",
        label: "Might",
        type: "number",
        display: "box",
        boxNote: "might_modifier_2",
      },
      {
        key: "might_modifier_2",
        label: "Might modifier",
        type: "calculated",
        formula: "floor((might - 10) / 2)",
        format: "signed",
      },
      { key: "might_modifier", label: "House rule", type: "text" },
    ]);
  });

  it("reports, and leaves as it is, an ability score whose key a formula can't read", async () => {
    const odd = {
      key: "2nd_might",
      label: "Second might",
      type: "number",
      abilityModifier: true,
    };
    await customType("creatures", [
      odd,
      { key: "parry", label: "Parry", type: "number", signed: true },
    ]);

    const result = await backfillSheetOptions(prisma, { apply: true });

    expect(result.unconverted).toEqual([
      { projectId, type: "creatures", key: "2nd_might" },
    ]);
    expect(await typeFields("creatures")).toEqual([
      odd,
      { key: "parry", label: "Parry", type: "number", format: "signed" },
    ]);
  });

  it("converts every schema when they take several batches", async () => {
    for (const slug of ["a", "b", "c", "d", "e"]) {
      await customType(slug, [
        { key: "parry", label: "Parry", type: "number", signed: true },
      ]);
    }
    const batches: number[] = [];

    const result = await backfillSheetOptions(prisma, {
      apply: true,
      batchSize: 2,
      onBatch: (progress) => batches.push(progress.schemas),
    });

    expect(result.schemas).toBe(6);
    expect(batches).toEqual([1, 3, 5, 6]);
    for (const slug of ["a", "b", "c", "d", "e"]) {
      expect(await typeFields(slug)).toEqual([
        { key: "parry", label: "Parry", type: "number", format: "signed" },
      ]);
    }
  });
});
