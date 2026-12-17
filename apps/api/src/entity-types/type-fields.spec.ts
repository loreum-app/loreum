import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";

/**
 * Typed fields on custom entity types: number options and sections in the
 * schema, and item values checked against it, including values written before
 * the API stored typed JSON.
 */
describe("Custom type fields (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;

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
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Stat World" });
    projectSlug = res.body.slug;
  });

  function call(method: "get" | "post" | "patch", path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  const shipSchema = [
    {
      key: "hull_class",
      label: "Hull class",
      type: "select",
      options: ["Corvette", "Frigate"],
    },
    {
      key: "ammo",
      label: "Ammo",
      type: "number",
      unit: "rounds",
      min: 0,
      max: 500,
      step: 10,
      section: "Offense",
    },
    {
      key: "shields",
      label: "Shields",
      type: "number",
      unit: "MJ",
      min: 0,
      max: 100,
      section: "Defense",
    },
    { key: "cloaked", label: "Cloak", type: "boolean", section: "Defense" },
    { key: "captain", label: "Captain", type: "entity_ref" },
  ];

  async function createShipType() {
    return call("post", "/entity-types", {
      name: "Starships",
      fieldSchema: shipSchema,
    }).expect(201);
  }

  describe("schema", () => {
    it("stores number units, ranges, steps, and sections as given", async () => {
      const res = await createShipType();

      expect(res.body.fieldSchema).toEqual(shipSchema);
    });

    it("trims section and unit names so a stray space doesn't start a new section", async () => {
      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          {
            key: "shields",
            label: "Shields",
            type: "number",
            unit: " MJ ",
            section: "Defense ",
          },
        ],
      }).expect(201);

      expect(res.body.fieldSchema).toEqual([
        {
          key: "shields",
          label: "Shields",
          type: "number",
          unit: "MJ",
          section: "Defense",
        },
      ]);
    });

    it("rejects a unit on a field that is not a number", async () => {
      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          { key: "name_plate", label: "Plate", type: "text", unit: "cm" },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        'Field "name_plate" is a text field; unit only apply to number fields.',
      );
      expect(await prisma.itemType.count()).toBe(0);
    });

    it("rejects a signed display on a field that is not a number", async () => {
      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          { key: "hull", label: "Hull", type: "text", signed: true },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        'Field "hull" is a text field; signed only apply to number fields.',
      );
      expect(await prisma.itemType.count()).toBe(0);
    });

    it("rejects a number field that is both signed and an ability score", async () => {
      const res = await call("post", "/entity-types", {
        name: "Heroes",
        fieldSchema: [
          {
            key: "might",
            label: "Might",
            type: "number",
            abilityModifier: true,
            signed: true,
          },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        'Field "might" can\'t be both signed and an ability score; an ability score already shows its modifier with a sign.',
      );
      expect(await prisma.itemType.count()).toBe(0);
    });

    it("saves a signed number field", async () => {
      const res = await call("post", "/entity-types", {
        name: "Duelists",
        fieldSchema: [
          {
            key: "initiative",
            label: "Initiative",
            type: "number",
            signed: true,
          },
        ],
      }).expect(201);

      expect(res.body.fieldSchema).toEqual([
        {
          key: "initiative",
          label: "Initiative",
          type: "number",
          signed: true,
        },
      ]);
    });

    it("saves a field placed on the sheet and a field placed in the summary", async () => {
      const res = await call("post", "/entity-types", {
        name: "Duelists",
        fieldSchema: [
          { key: "rank", label: "Rank", type: "text", placement: "summary" },
          {
            key: "might",
            label: "Might",
            type: "number",
            abilityModifier: true,
            placement: "sheet",
          },
        ],
      }).expect(201);

      expect(res.body.fieldSchema).toEqual([
        { key: "rank", label: "Rank", type: "text", placement: "summary" },
        {
          key: "might",
          label: "Might",
          type: "number",
          abilityModifier: true,
          placement: "sheet",
        },
      ]);
    });

    it("rejects a placement other than the summary or the sheet", async () => {
      const res = await call("post", "/entity-types", {
        name: "Duelists",
        fieldSchema: [
          { key: "rank", label: "Rank", type: "text", placement: "sidebar" },
        ],
      }).expect(400);

      expect(res.body.message).toEqual([
        "fieldSchema.0.placement must be one of the following values: summary, sheet",
      ]);
      expect(await prisma.itemType.count()).toBe(0);
    });

    it("rejects a minimum greater than the maximum", async () => {
      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          { key: "ammo", label: "Ammo", type: "number", min: 10, max: 5 },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        'Field "ammo" has a minimum (10) greater than its maximum (5).',
      );
    });

    it("rejects a blank section name", async () => {
      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          { key: "ammo", label: "Ammo", type: "number", section: "   " },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        'Field "ammo" has a blank section name. Leave it out to show the field without a section.',
      );
    });

    it("rejects a step that is not positive and a range bound that is not a number", async () => {
      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          { key: "ammo", label: "Ammo", type: "number", step: 0, min: "lots" },
        ],
      }).expect(400);

      expect(res.body.message).toEqual([
        "fieldSchema.0.min must be a number conforming to the specified constraints",
        "fieldSchema.0.step must be a positive number",
      ]);
    });

    it("keeps a stored key in an older format when the schema is edited", async () => {
      const type = (await createShipType()).body;
      await prisma.itemType.update({
        where: { id: type.id },
        data: {
          fieldSchema: [{ key: "shipClass", label: "Class", type: "text" }],
        },
      });

      const res = await call("patch", "/entity-types/starships", {
        fieldSchema: [
          { key: "shipClass", label: "Class", type: "text", section: "Hull" },
        ],
      }).expect(200);

      expect(res.body.fieldSchema).toEqual([
        { key: "shipClass", label: "Class", type: "text", section: "Hull" },
      ]);
    });
  });

  describe("reference targets", () => {
    it("keeps a reference field pointed at its custom type when that type is renamed", async () => {
      const weapons = (
        await call("post", "/entity-types", { name: "Weapons" }).expect(201)
      ).body;
      await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          {
            key: "main_gun",
            label: "Main gun",
            type: "entity_ref",
            entityTypeId: weapons.id,
          },
        ],
      }).expect(201);

      await call("patch", "/entity-types/weapons", {
        name: "Armaments",
      }).expect(200);

      const res = await call("get", "/entity-types/starships").expect(200);
      expect(res.body.fieldSchema).toEqual([
        {
          key: "main_gun",
          label: "Main gun",
          type: "entity_ref",
          entityTypeId: weapons.id,
        },
      ]);
    });

    it("converts a legacy slug target to the built-in type or custom type id it names", async () => {
      const weapons = (
        await call("post", "/entity-types", { name: "Weapons" }).expect(201)
      ).body;

      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          {
            key: "captain",
            label: "Captain",
            type: "entity_ref",
            entityTypeSlug: "characters",
          },
          {
            key: "main_gun",
            label: "Main gun",
            type: "entity_ref",
            entityTypeSlug: "weapons",
          },
        ],
      }).expect(201);

      expect(res.body.fieldSchema).toEqual([
        {
          key: "captain",
          label: "Captain",
          type: "entity_ref",
          entityTypeId: "CHARACTER",
        },
        {
          key: "main_gun",
          label: "Main gun",
          type: "entity_ref",
          entityTypeId: weapons.id,
        },
      ]);
    });

    it("stores a target given as a custom type's slug as that type's id", async () => {
      const weapons = (
        await call("post", "/entity-types", { name: "Weapons" }).expect(201)
      ).body;

      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          {
            key: "main_gun",
            label: "Main gun",
            type: "entity_ref",
            entityTypeId: "weapons",
          },
        ],
      }).expect(201);

      expect(res.body.fieldSchema).toEqual([
        {
          key: "main_gun",
          label: "Main gun",
          type: "entity_ref",
          entityTypeId: weapons.id,
        },
      ]);
    });

    it("rejects a target that is not a type in this world", async () => {
      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          {
            key: "main_gun",
            label: "Main gun",
            type: "entity_ref",
            entityTypeId: "not-a-type",
          },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        'Field "main_gun" refers to entity type "not-a-type", which is not a built-in type or a custom type in this world.',
      );
    });

    it("keeps a stored target whose type was deleted, so the schema stays saveable", async () => {
      const weapons = (
        await call("post", "/entity-types", { name: "Weapons" }).expect(201)
      ).body;
      const gun = {
        key: "main_gun",
        label: "Main gun",
        type: "entity_ref",
        entityTypeId: weapons.id,
      };
      await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [gun],
      }).expect(201);
      await request(app.getHttpServer())
        .delete(`/v1/projects/${projectSlug}/entity-types/weapons`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .expect(204);

      const res = await call("patch", "/entity-types/starships", {
        fieldSchema: [{ ...gun, label: "Main battery" }],
      }).expect(200);

      expect(res.body.fieldSchema).toEqual([{ ...gun, label: "Main battery" }]);
    });

    it("rejects a target on a field that is not an entity reference", async () => {
      const res = await call("post", "/entity-types", {
        name: "Starships",
        fieldSchema: [
          {
            key: "captain",
            label: "Captain",
            type: "text",
            entityTypeId: "CHARACTER",
          },
        ],
      }).expect(400);

      expect(res.body.message).toBe(
        'Field "captain" is a text field; entityTypeId only applies to entity_ref fields.',
      );
    });
  });

  describe("item values", () => {
    let typeId: string;
    let captainId: string;

    beforeEach(async () => {
      typeId = (await createShipType()).body.id;
      captainId = (
        await call("post", "/entities", {
          type: "CHARACTER",
          name: "Ilsa Vane",
        }).expect(201)
      ).body.id;
    });

    it("stores typed values for the type's fields", async () => {
      const res = await call("post", "/entities", {
        type: "ITEM",
        name: "Tern",
        item: {
          itemTypeId: typeId,
          fields: {
            hull_class: "Corvette",
            ammo: 240,
            shields: 62.5,
            cloaked: false,
            captain: captainId,
          },
        },
      }).expect(201);

      expect(res.body.item.fields).toEqual({
        hull_class: "Corvette",
        ammo: 240,
        shields: 62.5,
        cloaked: false,
        captain: captainId,
      });
    });

    it("rejects numbers outside the field's range, numeric strings, and unknown keys, storing nothing", async () => {
      const res = await call("post", "/entities", {
        type: "ITEM",
        name: "Tern",
        item: {
          itemTypeId: typeId,
          fields: { ammo: 900, shields: "40", warp: 9 },
        },
      }).expect(400);

      expect(res.body.message).toBe(
        'Invalid custom fields: Ammo (ammo) must be at most 500, got 900; Shields (shields) must be a number, got a string; "warp" is not a custom field for this entity type.',
      );
      expect(await prisma.entity.count({ where: { type: "ITEM" } })).toBe(0);
    });

    it("rejects an entity reference to an id that is not in this world", async () => {
      const res = await call("post", "/entities", {
        type: "ITEM",
        name: "Tern",
        item: { itemTypeId: typeId, fields: { captain: "no-such-entity" } },
      }).expect(400);

      expect(res.body.message).toBe(
        'Invalid custom fields: no entity in this world has the id or slug "no-such-entity".',
      );
    });

    it("stores an entity reference given as a slug as the entity's id", async () => {
      const res = await call("post", "/entities", {
        type: "ITEM",
        name: "Tern",
        item: { itemTypeId: typeId, fields: { captain: "ilsa-vane" } },
      }).expect(201);

      expect(res.body.item.fields).toEqual({ captain: captainId });
    });

    it("keeps legacy string values and retired fields when another field is edited", async () => {
      const tern = (
        await call("post", "/entities", {
          type: "ITEM",
          name: "Tern",
          item: { itemTypeId: typeId },
        }).expect(201)
      ).body;
      // As stored before values were typed: every value a string, plus a key
      // whose field has since left the schema.
      await prisma.item.update({
        where: { entityId: tern.id },
        data: {
          fields: { ammo: "240", cloaked: "true", crew: "12" },
        },
      });

      const res = await call("patch", "/entities/tern", {
        item: { fields: { shields: 80 } },
      }).expect(200);

      expect(res.body.item.fields).toEqual({
        ammo: "240",
        cloaked: "true",
        crew: "12",
        shields: 80,
      });
    });

    it("replaces a legacy string value with a typed one and clears values sent as null", async () => {
      const tern = (
        await call("post", "/entities", {
          type: "ITEM",
          name: "Tern",
          item: { itemTypeId: typeId },
        }).expect(201)
      ).body;
      await prisma.item.update({
        where: { entityId: tern.id },
        data: { fields: { ammo: "240", crew: "12" } },
      });

      const res = await call("patch", "/entities/tern", {
        item: { fields: { ammo: 240, crew: null } },
      }).expect(200);

      expect(res.body.item.fields).toEqual({ ammo: 240 });
    });

    it("creates an item whose type is given by its slug, checking its values against that type", async () => {
      const res = await call("post", "/entities", {
        type: "ITEM",
        name: "Tern",
        item: { itemTypeId: "starships", fields: { ammo: 240 } },
      }).expect(201);

      expect(res.body.item.itemTypeId).toBe(typeId);
      expect(res.body.item.fields).toEqual({ ammo: 240 });
    });

    it("moves an item to a type given by its slug and checks values against that type", async () => {
      const relicType = (
        await call("post", "/entity-types", {
          name: "Relics",
          fieldSchema: [{ key: "age_years", label: "Age", type: "number" }],
        }).expect(201)
      ).body;
      await call("post", "/entities", {
        type: "ITEM",
        name: "Tern",
        item: { itemTypeId: typeId },
      }).expect(201);

      const res = await call("patch", "/entities/tern", {
        item: { itemTypeId: "relics", fields: { age_years: 900 } },
      }).expect(200);

      expect(res.body.item.itemTypeId).toBe(relicType.id);
      expect(res.body.item.fields).toEqual({ age_years: 900 });
    });

    it("rejects an item type slug that names no type in this world", async () => {
      const res = await call("post", "/entities", {
        type: "ITEM",
        name: "Tern",
        item: { itemTypeId: "no-such-type" },
      }).expect(400);

      expect(res.body.message).toBe(
        "itemTypeId does not belong to this project",
      );
    });

    it("rejects the slug of a type that belongs to another world", async () => {
      const other = await request(app.getHttpServer())
        .post("/v1/projects")
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Other World" })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/v1/projects/${other.body.slug}/entity-types`)
        .set("Cookie", authCookie)
        .set("x-csrf-token", csrfToken)
        .send({ name: "Relics" })
        .expect(201);

      const res = await call("post", "/entities", {
        type: "ITEM",
        name: "Tern",
        item: { itemTypeId: "relics" },
      }).expect(400);

      expect(res.body.message).toBe(
        "itemTypeId does not belong to this project",
      );
    });

    it("checks values against the type the item moves to in the same update", async () => {
      const relicType = (
        await call("post", "/entity-types", {
          name: "Relics",
          fieldSchema: [{ key: "age_years", label: "Age", type: "number" }],
        }).expect(201)
      ).body;
      await call("post", "/entities", {
        type: "ITEM",
        name: "Tern",
        item: { itemTypeId: typeId, fields: { ammo: 240 } },
      }).expect(201);

      const res = await call("patch", "/entities/tern", {
        item: { itemTypeId: relicType.id, fields: { age_years: 900 } },
      }).expect(200);

      expect(res.body.item.itemTypeId).toBe(relicType.id);
      expect(res.body.item.fields).toEqual({ ammo: 240, age_years: 900 });
    });
  });
});
