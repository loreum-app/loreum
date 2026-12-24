import { readFileSync } from "fs";
import path from "path";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { FieldDefinition } from "@loreum/types";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaService } from "../../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../../test/helpers";
import { questWorld, type QuestWorld } from "../../test/quest-world";
import { nameWorldFields } from "./field-export-names";

const field = (
  key: string,
  type: FieldDefinition["type"] = "number",
  rest: object = {},
): FieldDefinition => ({ key, label: key, type, ...rest });

const BACKFILL = readFileSync(
  path.resolve(
    __dirname,
    "../../../prisma/migrations/20270303000100_field_export_names_backfill/migration.sql",
  ),
  "utf8",
);

describe("Names of custom fields in the game data export (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let previous: pg.Client;
  let world: QuestWorld;
  /** The world's own type, called Creatures. */
  let creatures: string;

  beforeAll(async () => {
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    previous = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await previous.connect();
  });

  afterAll(async () => {
    delete process.env.QUESTS_ENABLED;
    await previous.end();
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module, "VIDEO_GAME");
    const res = await world
      .call("post", "/entity-types", {
        name: "Creatures",
        fieldSchema: [field("hit_points")],
      })
      .expect(201);
    creatures = res.body.id as string;
  });

  const save = async (fieldSchema: FieldDefinition[]) => {
    const res = await world.call("patch", "/entity-types/creatures", {
      fieldSchema,
    });
    expect(res.status, res.text).toBe(200);
  };
  /** Undoes the world's latest change. */
  const undoLatest = async () => {
    const { id } = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId },
      orderBy: { sequence: "desc" },
    });
    await world.call("post", `/history/${id}/undo`).expect(200);
  };
  /** As the previous release writes a type's fields: the whole list. */
  const previousSaves = (fields: FieldDefinition[]) =>
    previous.query(
      `UPDATE "item_types" SET "fieldSchema" = $2 WHERE "id" = $1`,
      [creatures, JSON.stringify(fields)],
    );
  /** The stored names of a type's fields by key, and by "table.column". */
  const names = async (typeKey = creatures) => {
    const rows = await prisma.fieldExportName.findMany({
      where: { projectId: world.projectId, typeKey },
      orderBy: { name: "asc" },
    });
    const byField: Record<string, string[]> = {};
    for (const { tableKey, fieldKey, name } of rows) {
      const key = tableKey ? `${tableKey}.${fieldKey}` : fieldKey;
      (byField[key] ??= []).push(name);
    }
    return byField;
  };

  it("keeps a field's name when a field that would share it is added, and gives the new one a code", async () => {
    await save([field("hitpoints"), field("hit_points")]);

    expect(await names()).toEqual({
      hit_points: ["HitPoints"],
      hitpoints: ["Hitpoints_ce2886da"],
    });
  });

  it("keeps a field's name when it gets another label or place", async () => {
    await save([field("armor"), { ...field("hit_points"), label: "Health" }]);

    expect(await names()).toEqual({
      hit_points: ["HitPoints"],
      armor: ["Armor"],
    });
  });

  it("doesn't give a deleted field's name to another field", async () => {
    await save([]);
    await save([field("hitpoints")]);

    expect((await names()).hitpoints).toEqual(["Hitpoints_ce2886da"]);
  });

  it("names the columns of a new type after the old name, and uses the first name again after changing back", async () => {
    await save([field("hit_points", "pool"), field("hit_points_max")]);
    await save([field("hit_points"), field("hit_points_max")]);

    expect(await names()).toEqual({
      hit_points: ["HitPoints", "HitPointsCurrent", "HitPointsMax"],
      hit_points_max: ["HitPointsMax_c235edd9"],
    });
  });

  it("gives a column of a changed type a code when another field has its name", async () => {
    await save([field("hit_points"), field("hit_points_max")]);
    await save([field("hit_points", "pool"), field("hit_points_max")]);

    expect(await names()).toEqual({
      hit_points: [
        "HitPoints",
        "HitPoints_d4d135d7Current",
        "HitPoints_d4d135d7Max",
      ],
      hit_points_max: ["HitPointsMax"],
    });
  });

  it("names a table field's table and each of its columns, apart from the sheet's", async () => {
    await save([
      field("hit_points"),
      field("attacks", "table", {
        columns: [field("name", "text"), field("damage")],
      }),
      field("attack_s"),
    ]);

    expect(await names()).toEqual({
      hit_points: ["HitPoints"],
      attacks: ["Attacks"],
      "attacks.name": ["NameField"],
      "attacks.damage": ["Damage"],
      attack_s: [expect.stringMatching(/^AttackS_[0-9a-f]{8}$/)],
    });
  });

  it("names the fields of a built-in type, clear of the type's own columns", async () => {
    await world
      .call("put", "/entity-schemas/character", {
        fieldSchema: [field("species", "text"), field("strength")],
      })
      .expect(200);

    expect(await names("CHARACTER")).toEqual({
      species: ["SpeciesField"],
      strength: ["Strength"],
    });
  });

  it("brings a field back under its name when its deletion is undone", async () => {
    await save([]);
    await undoLatest();
    await save([field("hit_points"), field("hitpoints")]);

    expect(await names()).toEqual({
      hit_points: ["HitPoints"],
      hitpoints: ["Hitpoints_ce2886da"],
    });
  });

  it("brings a type's names back when its deletion is undone", async () => {
    await save([field("hitpoints"), field("hit_points")]);
    const before = await names();
    await world
      .call("delete", "/entity-types/creatures")
      .expect((res) => expect(res.status, res.text).toBeLessThan(300));

    await undoLatest();

    expect(await names()).toEqual(before);
  });

  describe("beside the previous release", () => {
    it("keeps every name through a list that the previous release saves", async () => {
      await previousSaves([field("hitpoints"), field("hit_points")]);
      await nameWorldFields(prisma, world.projectId);

      expect(await names()).toEqual({
        hit_points: ["HitPoints"],
        hitpoints: ["Hitpoints_ce2886da"],
      });
    });

    it("names a field that it added before one that is added later", async () => {
      await previousSaves([field("hit_points"), field("armor_class")]);
      await save([
        field("armorclass"),
        field("hit_points"),
        field("armor_class"),
      ]);

      expect(await names()).toMatchObject({
        armor_class: ["ArmorClass"],
        armorclass: [expect.stringMatching(/^Armorclass_/)],
      });
    });

    it("names a field that it added when undoing the change removes it", async () => {
      await save([field("hit_points"), field("armor_class")]);
      // As if the previous release had made the change.
      await prisma.fieldExportName.deleteMany({
        where: { fieldKey: "armor_class" },
      });

      await undoLatest();

      expect((await names()).armor_class).toEqual(["ArmorClass"]);
    });

    it("stores the names that existing fields had before names were stored, whatever they are", async () => {
      const fields = [
        field("hit_points"),
        field("hitpoints"),
        field("armored", "boolean"),
        field("hp", "pool"),
        field("hp_max"),
        field("patron", "entity_ref"),
        field("patron_id", "text"),
        field("initiative", "calculated"),
        field("3rd_eye", "text"),
        field("сила"),
        field("name", "text"),
        field("species", "text"),
        field("mana", "pool"),
        field("attacks", "table", {
          columns: [
            field("name", "text"),
            field("to_hit"),
            field("tohit"),
            field("bonus", "calculated"),
          ],
        }),
      ];
      await prisma.entityFieldSchema.create({
        data: {
          projectId: world.projectId,
          entityType: "CHARACTER",
          fieldSchema: fields as object[],
        },
      });
      const creatureNames = await names();

      await previous.query(BACKFILL);
      await previous.query(BACKFILL);

      // Copied from an export made before names were stored.
      expect(await names("CHARACTER")).toEqual({
        hit_points: ["HitPoints_d4d135d7"],
        hitpoints: ["Hitpoints_ce2886da"],
        armored: ["Armored"],
        hp: ["Hp_93969d19Current", "Hp_93969d19Max"],
        hp_max: ["HpMax_e007393d"],
        patron: ["Patron_6e753a6bId"],
        patron_id: ["PatronId_03a612fd"],
        initiative: ["Initiative", "InitiativeText"],
        "3rd_eye": ["Field3rdEye"],
        сила: ["Fielddea119aa"],
        name: ["NameField"],
        species: ["SpeciesField"],
        mana: ["ManaCurrent", "ManaMax"],
        attacks: ["Attacks"],
        "attacks.name": ["NameField"],
        "attacks.to_hit": ["ToHit_82ec3baf"],
        "attacks.tohit": ["Tohit_30a1faea"],
        "attacks.bonus": ["Bonus", "BonusText"],
      });
      expect(await names()).toEqual(creatureNames);
      // The API names nothing else.
      await nameWorldFields(prisma, world.projectId);
      expect(Object.keys(await names("CHARACTER"))).toHaveLength(18);
    });
  });
});
