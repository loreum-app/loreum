import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import type { FieldDefinition } from "./field-schema";

/**
 * The per-type switch that shows or hides a type's sheet on the public wiki:
 * with it off, the wiki serves the type's summary fields and nothing from
 * its sheet, neither stored values nor calculated ones.
 */

const creatureFields: FieldDefinition[] = [
  { key: "habitat", label: "Habitat", type: "text" },
  {
    key: "challenge",
    label: "Challenge",
    type: "number",
    placement: "summary",
  },
  {
    key: "strength",
    label: "Strength",
    type: "number",
    display: "box",
    boxNote: "strength_modifier",
    placement: "sheet",
    section: "Ability scores",
  },
  {
    key: "strength_modifier",
    label: "Strength modifier",
    type: "calculated",
    formula: "floor((strength - 10) / 2)",
    format: "signed",
    placement: "sheet",
    section: "Ability scores",
  },
  {
    key: "hit_points",
    label: "Hit points",
    type: "pool",
    placement: "sheet",
    section: "Stat block",
  },
  {
    key: "attacks",
    label: "Attacks",
    type: "table",
    columns: [
      { key: "name", label: "Name", type: "text" },
      { key: "damage", label: "Damage", type: "dice" },
    ],
    section: "Stat block",
  },
];

const creatureValues = {
  habitat: "Mountain caves",
  challenge: 17,
  strength: 27,
  hit_points: { current: 256, max: 256 },
  attacks: [{ id: "bite", cells: { name: "Bite", damage: "2d10+8" } }],
};

describe("Sheet on the public wiki (integration)", () => {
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
      .send({ name: "Dragon Coast", visibility: "PUBLIC" })
      .expect(201);
    projectSlug = res.body.slug;
  });

  function call(
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  function wiki(entitySlug: string) {
    return request(app.getHttpServer())
      .get(`/v1/worlds/${projectSlug}/entities/${entitySlug}`)
      .expect(200);
  }

  const summaryFields = [
    { key: "habitat", label: "Habitat", type: "text" },
    {
      key: "challenge",
      label: "Challenge",
      type: "number",
      placement: "summary",
    },
  ];

  async function createDragonType() {
    const type = await call("post", "/entity-types", {
      name: "Creatures",
      fieldSchema: creatureFields,
    }).expect(201);
    await call("post", "/entities", {
      type: "ITEM",
      name: "Ancient Red Dragon",
      item: { itemTypeId: type.body.id, fields: creatureValues },
    }).expect(201);
    return type.body as { id: string; slug: string; showSheetOnWiki: boolean };
  }

  it("shows a custom type's sheet on the wiki until its switch is turned off", async () => {
    const type = await createDragonType();
    expect(type.showSheetOnWiki).toBe(true);
    const shown = await wiki("ancient-red-dragon");
    expect(shown.body.item.fields).toEqual(creatureValues);
    expect(shown.body.calculated).toEqual({
      strength_modifier: { value: 8, display: "+8" },
    });

    await call("patch", `/entity-types/${type.slug}`, {
      showSheetOnWiki: false,
    }).expect(200);
    const hidden = await wiki("ancient-red-dragon");

    expect(hidden.body.fieldSchema).toEqual(summaryFields);
    expect(hidden.body.item.itemType.fieldSchema).toEqual(summaryFields);
    expect(hidden.body.item.fields).toEqual({
      habitat: "Mountain caves",
      challenge: 17,
    });
    expect(hidden.body.calculated).toEqual({});
  });

  it("leaves a built-in type's sheet fields, retired values, and calculated values off the wiki while its switch is off", async () => {
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: creatureFields,
      showSheetOnWiki: false,
    }).expect(200);
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Vex",
      character: { customFields: creatureValues },
    }).expect(201);
    // A value kept from a field since removed from the sheet.
    const vex = await prisma.entity.findFirstOrThrow({
      where: { slug: "vex" },
    });
    await prisma.character.update({
      where: { entityId: vex.id },
      data: { customFields: { ...creatureValues, true_name: "Vexirax" } },
    });

    const res = await wiki("vex");

    expect(res.body.fieldSchema).toEqual(summaryFields);
    expect(res.body.character.customFields).toEqual({
      habitat: "Mountain caves",
      challenge: 17,
    });
    expect(res.body.calculated).toEqual({});
  });

  it("reads only the summary fields of a linked record whose type hides its sheet on the wiki", async () => {
    const weapons = await call("post", "/entity-types", {
      name: "Weapons",
      fieldSchema: [
        { key: "rank", label: "Rank", type: "number" },
        { key: "damage", label: "Damage", type: "number", placement: "sheet" },
        {
          key: "dps",
          label: "DPS",
          type: "calculated",
          formula: "damage * 2",
          placement: "sheet",
        },
      ],
      showSheetOnWiki: false,
    }).expect(201);
    const ships = await call("post", "/entity-types", {
      name: "Ships",
      fieldSchema: [
        {
          key: "main_weapon",
          label: "Main weapon",
          type: "entity_ref",
          entityTypeId: weapons.body.id,
          placement: "sheet",
        },
        {
          key: "weapon_rank",
          label: "Weapon rank",
          type: "calculated",
          formula: "main_weapon.rank",
          placement: "sheet",
        },
        {
          key: "weapon_damage",
          label: "Weapon damage",
          type: "calculated",
          formula: "main_weapon.damage",
          placement: "sheet",
        },
        {
          key: "weapon_dps",
          label: "Weapon DPS",
          type: "calculated",
          formula: "main_weapon.dps",
          placement: "sheet",
        },
      ],
    }).expect(201);
    await call("post", "/entities", {
      type: "ITEM",
      name: "Railgun",
      item: {
        itemTypeId: weapons.body.id,
        fields: { rank: 3, damage: 400 },
      },
    }).expect(201);
    await call("post", "/entities", {
      type: "ITEM",
      name: "Gladius",
      item: {
        itemTypeId: ships.body.id,
        fields: { main_weapon: "railgun" },
      },
    }).expect(201);

    const onWiki = await wiki("gladius");
    const inWorkspace = await call("get", "/entities/gladius").expect(200);

    expect(onWiki.body.calculated).toEqual({
      weapon_rank: { value: 3, display: "3" },
      weapon_damage: { value: null, display: "" },
      weapon_dps: { value: null, display: "" },
    });
    expect(inWorkspace.body.calculated).toEqual({
      weapon_rank: { value: 3, display: "3" },
      weapon_damage: { value: 400, display: "400" },
      weapon_dps: { value: 800, display: "800" },
    });
  });

  it("counts a built-in type whose fields were never saved as showing its sheet", async () => {
    const res = await call("get", "/entity-schemas/LOCATION/wiki").expect(200);

    expect(res.body).toEqual({ showSheetOnWiki: true });
  });

  it("turns a built-in type's sheet off on its own, keeping its fields", async () => {
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: creatureFields,
    }).expect(200);

    const saved = await call("put", "/entity-schemas/CHARACTER/wiki", {
      showSheetOnWiki: false,
    }).expect(200);

    expect(saved.body).toEqual({ showSheetOnWiki: false });
    const fields = await call("get", "/entity-schemas/CHARACTER").expect(200);
    expect(fields.body.map((f: FieldDefinition) => f.key)).toEqual(
      creatureFields.map((f) => f.key),
    );
  });

  it("turns a sheet off while one of its formulas reads a deleted type", async () => {
    const weapons = await call("post", "/entity-types", {
      name: "Sidearms",
      fieldSchema: [{ key: "dps", label: "DPS", type: "number" }],
    }).expect(201);
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: [
        {
          key: "sidearm",
          label: "Sidearm",
          type: "entity_ref",
          entityTypeId: weapons.body.id,
        },
        {
          key: "double",
          label: "Double",
          type: "calculated",
          formula: "sidearm.dps * 2",
        },
      ],
    }).expect(200);
    await call("delete", `/entity-types/${weapons.body.slug}`).expect(204);

    const saved = await call("put", "/entity-schemas/CHARACTER/wiki", {
      showSheetOnWiki: false,
    }).expect(200);

    expect(saved.body).toEqual({ showSheetOnWiki: false });
  });

  it("records the switch in the history, and undo turns it back on", async () => {
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: creatureFields,
    }).expect(200);
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: creatureFields,
      showSheetOnWiki: false,
    }).expect(200);

    const history = await call(
      "get",
      "/history?targetModel=EntityFieldSchema",
    ).expect(200);
    const [entry] = history.body.entries;
    expect(entry.summary).toBe("Hid the sheet from the public wiki");

    await call("post", `/history/${entry.id}/undo`).expect(200);
    const after = await call("get", "/entity-schemas/CHARACTER/wiki").expect(
      200,
    );
    expect(after.body).toEqual({ showSheetOnWiki: true });
  });

  it("lets an MCP client turn a type's sheet off without resending its fields", async () => {
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: creatureFields,
    }).expect(200);
    const user = await prisma.user.findFirstOrThrow();
    const project = await prisma.project.findFirstOrThrow({
      where: { slug: projectSlug },
    });
    const { key } = await module
      .get(ApiKeysService)
      .create(project.id, user.id, { name: "rw", permissions: "READ_WRITE" });
    const mcp = new TestMcpClient(app, `/v1/mcp/${projectSlug}`, key);

    const saved = await mcp.run("update_entity_field_schema", {
      entityType: "CHARACTER",
      showSheetOnWiki: false,
    });
    const read = await mcp.run<{
      fieldSchema: FieldDefinition[];
      showSheetOnWiki: boolean;
    }>("get_entity_field_schema", { entityType: "CHARACTER" });

    expect(saved.text).toBe(
      "Updated custom field schema for CHARACTER with 6 field(s); the public wiki hides its sheet.",
    );
    expect(read.data.showSheetOnWiki).toBe(false);
    expect(read.data.fieldSchema.map((f) => f.key)).toEqual(
      creatureFields.map((f) => f.key),
    );
  });
});
