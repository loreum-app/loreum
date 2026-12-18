import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import type { Prisma } from "../../generated/prisma/client";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import {
  mergeCustomFields,
  prepareFieldSchema,
  type FieldDefinition,
} from "./field-schema";

/**
 * Table fields: columns in the schema, rows in writes (full lists and row
 * changes), aggregates and calculated columns, and formulas that read a
 * linked record's fields on every read path.
 */

// prepareFieldSchema reads the database only for entity_ref targets and
// formulas that read through links, which the unit cases below don't have.
const noLookups = {} as Prisma.TransactionClient;

async function refusal(fields: FieldDefinition[]): Promise<string> {
  try {
    await prepareFieldSchema(noLookups, "project", fields, []);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("The schema was saved");
}

/** Row ids r1, r2, ... in the order rows are added. */
function sequentialIds() {
  let next = 0;
  return () => `r${++next}`;
}

const attacks: FieldDefinition = {
  key: "attacks",
  label: "Attacks",
  type: "table",
  columns: [
    { key: "name", label: "Name", type: "text" },
    { key: "damage", label: "Damage", type: "number" },
    { key: "hits", label: "Hits", type: "number" },
    { key: "cooldown", label: "Cooldown", type: "number", unit: "s" },
    {
      key: "dps",
      label: "DPS",
      type: "calculated",
      formula: "damage * hits / cooldown",
      decimals: 1,
    },
  ],
};

const totalDps: FieldDefinition = {
  key: "total_dps",
  label: "Total DPS",
  type: "calculated",
  formula: "sum(attacks.dps)",
  decimals: 1,
};

function mergeRefusal(
  schema: FieldDefinition[],
  current: Record<string, unknown>,
  changes: Record<string, unknown>,
): string {
  try {
    mergeCustomFields(schema, current, changes, null, {
      newRowId: sequentialIds(),
    });
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("The values were merged");
}

describe("table field schemas", () => {
  it("saves a table on the sheet with its column formulas trimmed", async () => {
    const saved = await prepareFieldSchema(
      noLookups,
      "project",
      [
        {
          ...attacks,
          columns: [
            ...attacks.columns!.slice(0, 4),
            {
              key: "dps",
              label: "DPS",
              type: "calculated",
              formula: " damage * hits / cooldown ",
            },
          ],
        },
        totalDps,
      ],
      [],
    );

    expect(saved[0]).toEqual({
      ...attacks,
      placement: "sheet",
      columns: [
        ...attacks.columns!.slice(0, 4),
        {
          key: "dps",
          label: "DPS",
          type: "calculated",
          formula: "damage * hits / cooldown",
        },
      ],
    });
  });

  it.each<[string, FieldDefinition[], string]>([
    [
      "a table without columns",
      [{ key: "attacks", label: "Attacks", type: "table" }],
      'Table "attacks" needs at least one column, such as { "key": "name", "label": "Name", "type": "text" }.',
    ],
    [
      "a table with more than 20 columns",
      [
        {
          ...attacks,
          columns: Array.from({ length: 21 }, (_, i) => ({
            key: `c${i}`,
            label: `C${i}`,
            type: "number" as const,
          })),
        },
      ],
      'Table "attacks" has 21 columns; a table can have at most 20.',
    ],
    [
      "a table placed in the summary",
      [{ ...attacks, placement: "summary" }],
      'Table "attacks" is set to show in the summary, but tables are always on the sheet; leave placement out or set it to "sheet".',
    ],
    [
      "a column key used twice",
      [
        {
          ...attacks,
          columns: [
            { key: "name", label: "Name", type: "text" },
            { key: "name", label: "Nickname", type: "text" },
          ],
        },
      ],
      'Table "attacks" has the column key "name" more than once.',
    ],
    [
      "a column key that is also a field key",
      [{ key: "damage", label: "Damage", type: "number" }, attacks],
      'Table "attacks" has a column "damage", which is also a field of this type; rename one so each name in a formula has one meaning.',
    ],
    [
      "a column key in the wrong format",
      [
        {
          ...attacks,
          columns: [{ key: "Armour Pen", label: "AP", type: "number" }],
        },
      ],
      'Column "Armour Pen" of table "attacks" must be lowercase letters, digits and single underscores (e.g. armour_penetration).',
    ],
    [
      "a select column without options",
      [
        {
          ...attacks,
          columns: [{ key: "mount", label: "Mount", type: "select" }],
        },
      ],
      'Column "mount" of table "attacks" is a select column and needs at least one option.',
    ],
    [
      "a calculated column without a formula",
      [
        {
          ...attacks,
          columns: [{ key: "dps", label: "DPS", type: "calculated" }],
        },
      ],
      'Column "dps" of table "attacks" is a calculated column and needs a formula, such as damage * hits / cooldown.',
    ],
    [
      "a unit on a text column",
      [
        {
          ...attacks,
          columns: [{ key: "name", label: "Name", type: "text", unit: "m" }],
        },
      ],
      'Column "name" of table "attacks" is a text column; unit only applies to number or calculated columns.',
    ],
    [
      "columns on a field that isn't a table",
      [
        {
          key: "damage",
          label: "Damage",
          type: "number",
          columns: [{ key: "x", label: "X", type: "number" }],
        },
      ],
      'Field "damage" is a number field; columns only applies to table fields.',
    ],
    [
      "a column formula with an unknown name",
      [
        {
          ...attacks,
          columns: [
            ...attacks.columns!.slice(0, 4),
            {
              key: "dps",
              label: "DPS",
              type: "calculated",
              formula: "damage * hitz / cooldown",
            },
          ],
        },
      ],
      "The formula for Attacks › DPS can't be saved: Unknown field: hitz. Did you mean Hits?",
    ],
    [
      "a field that reads a table column without an aggregate",
      [attacks, { ...totalDps, formula: "attacks.dps * 2" }],
      "The formula for Total DPS can't be saved: Attacks › DPS has a value per row; combine them with sum, count, average, min, or max, such as sum(attacks.dps).",
    ],
    [
      "a link column whose type isn't chosen",
      [
        {
          key: "hardpoints",
          label: "Hardpoints",
          type: "table",
          columns: [
            { key: "weapon", label: "Weapon", type: "entity_ref" },
            {
              key: "dps",
              label: "DPS",
              type: "calculated",
              formula: "weapon.dps",
            },
          ],
        },
      ],
      "The formula for Hardpoints › DPS can't be saved: Weapon can link to any record, so its fields can't be read; choose the type it links to.",
    ],
  ])("refuses %s", async (_case, fields, message) => {
    expect(await refusal(fields)).toBe(message);
  });
});

describe("table values", () => {
  const schema = [attacks, totalDps];
  const stored = {
    attacks: [
      { id: "a1", cells: { name: "Psi blades", damage: 8, hits: 2 } },
      { id: "a2", cells: { name: "Warp blades", damage: 20, hits: 1 } },
    ],
  };

  it("replaces the table with a full list, keeping the ids it is sent and giving new rows one", () => {
    const merged = mergeCustomFields(
      schema,
      stored,
      {
        attacks: [
          { id: "a2", cells: { name: "Warp blades", damage: 25 } },
          { cells: { name: "Shockwave", damage: 6, hits: 1 } },
        ],
      },
      null,
      { newRowId: sequentialIds() },
    );

    expect(merged).toEqual({
      attacks: [
        { id: "a2", cells: { name: "Warp blades", damage: 25 } },
        { id: "r1", cells: { name: "Shockwave", damage: 6, hits: 1 } },
      ],
    });
  });

  it("applies row changes: removes, merges updated cells with null clearing one, and appends added rows", () => {
    const merged = mergeCustomFields(
      schema,
      stored,
      {
        attacks: {
          remove: ["a2"],
          update: [{ id: "a1", cells: { damage: 10, hits: null } }],
          add: [{ cells: { name: "Charge", cooldown: 0.5 } }],
        },
      },
      null,
      { newRowId: sequentialIds() },
    );

    expect(merged).toEqual({
      attacks: [
        { id: "a1", cells: { name: "Psi blades", damage: 10 } },
        { id: "r1", cells: { name: "Charge", cooldown: 0.5 } },
      ],
    });
  });

  it("gives an added row an id no other row has", () => {
    const ids = ["a1", "a1", "r9"];
    const merged = mergeCustomFields(
      schema,
      stored,
      { attacks: { add: [{ cells: { name: "Charge" } }] } },
      null,
      { newRowId: () => ids.shift()! },
    );

    expect((merged.attacks as { id: string }[]).map((row) => row.id)).toEqual([
      "a1",
      "a2",
      "r9",
    ]);
  });

  it("gives each new row of a full list its own id", () => {
    const ids = ["r1", "r1", "r2"];
    const merged = mergeCustomFields(
      schema,
      {},
      { attacks: [{ cells: { name: "Bite" } }, { cells: { name: "Claw" } }] },
      null,
      { newRowId: () => ids.shift()! },
    );

    expect(merged).toEqual({
      attacks: [
        { id: "r1", cells: { name: "Bite" } },
        { id: "r2", cells: { name: "Claw" } },
      ],
    });
  });

  it("keeps the cell of a column that left the schema when the row is resent", () => {
    const merged = mergeCustomFields(
      schema,
      { attacks: [{ id: "a1", cells: { name: "Psi blades", reach: 1 } }] },
      { attacks: [{ id: "a1", cells: { name: "Psi blades", damage: 8 } }] },
    );

    expect(merged).toEqual({
      attacks: [
        { id: "a1", cells: { reach: 1, name: "Psi blades", damage: 8 } },
      ],
    });
  });

  it.each<[string, Record<string, unknown>, string]>([
    [
      "a cell of an unknown column",
      { attacks: [{ cells: { name: "Bite", rnge: 3 } }] },
      'Invalid custom fields: Attacks (attacks) row 1 has no column "rnge".',
    ],
    [
      "a value for a calculated column",
      { attacks: { update: [{ id: "a1", cells: { dps: 30 } }] } },
      "Invalid custom fields: Attacks (attacks) row a1: DPS is calculated from Damage, Hits, and Cooldown; change those instead.",
    ],
    [
      "a cell of the wrong type",
      { attacks: { add: [{ cells: { damage: "8" } }] } },
      "Invalid custom fields: Attacks (attacks) added row 1 › Damage must be a number, got a string.",
    ],
    [
      "a text cell over 1000 characters",
      { attacks: [{ cells: { name: "x".repeat(1001) } }] },
      "Invalid custom fields: Attacks (attacks) row 1 › Name holds at most 1000 characters, got 1001.",
    ],
    [
      "more than 200 rows",
      {
        attacks: Array.from({ length: 201 }, (_, i) => ({
          cells: { damage: i },
        })),
      },
      "Invalid custom fields: Attacks (attacks) holds at most 200 rows, got 201.",
    ],
    [
      "an update of a row the table doesn't have",
      { attacks: { update: [{ id: "a9", cells: { damage: 1 } }] } },
      'Invalid custom fields: Attacks (attacks) has no row "a9" to update.',
    ],
    [
      "a removal of a row the table doesn't have",
      { attacks: { remove: ["a9"] } },
      'Invalid custom fields: Attacks (attacks) has no row "a9" to remove.',
    ],
    [
      "a row id sent twice",
      {
        attacks: [
          { id: "a1", cells: {} },
          { id: "a1", cells: {} },
        ],
      },
      'Invalid custom fields: Attacks (attacks) has the row id "a1" more than once.',
    ],
    [
      "a value that is neither rows nor row changes",
      { attacks: "Psi blades" },
      'Invalid custom fields: Attacks (attacks) must be a list of rows such as [{ "cells": { ... } }], or row changes with add, update, and remove, got a string.',
    ],
  ])("refuses %s, naming the table and row", (_case, changes, message) => {
    expect(mergeRefusal(schema, stored, changes)).toBe(message);
  });
});

describe("Sheet tables (integration)", () => {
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
      .send({ name: "Verse", visibility: "PUBLIC" })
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

  const weaponFields: FieldDefinition[] = [
    { key: "alpha_damage", label: "Alpha damage", type: "number" },
    { key: "fire_rate", label: "Fire rate", type: "number", unit: "rpm" },
    {
      key: "dps",
      label: "DPS",
      type: "calculated",
      formula: "alpha_damage * fire_rate / 60",
      decimals: 1,
    },
  ];

  function shipFields(weaponTypeId: string): FieldDefinition[] {
    return [
      {
        key: "hardpoints",
        label: "Hardpoints",
        type: "table",
        columns: [
          { key: "hardpoint", label: "Hardpoint", type: "text" },
          {
            key: "mount",
            label: "Mount",
            type: "select",
            options: ["Fixed", "Gimbal", "Turret"],
          },
          {
            key: "weapon",
            label: "Weapon",
            type: "entity_ref",
            entityTypeId: weaponTypeId,
          },
          {
            key: "dps",
            label: "DPS",
            type: "calculated",
            formula: "weapon.dps",
            decimals: 1,
          },
        ],
      },
      {
        key: "total_dps",
        label: "Total DPS",
        type: "calculated",
        formula: "sum(hardpoints.dps)",
        decimals: 1,
      },
    ];
  }

  /** Ship weapons with a mass driver, and Ships with a Gladius fitted with it twice. */
  async function buildFleet() {
    const weapons = await call("post", "/entity-types", {
      name: "Ship weapons",
      fieldSchema: weaponFields,
    }).expect(201);
    const ships = await call("post", "/entity-types", {
      name: "Ships",
      fieldSchema: shipFields(weapons.body.id),
    }).expect(201);
    const massDriver = await call("post", "/entities", {
      type: "ITEM",
      name: "Mass driver S3",
      item: {
        itemTypeId: weapons.body.id,
        fields: { alpha_damage: 130, fire_rate: 400 },
      },
    }).expect(201);
    const gladius = await call("post", "/entities", {
      type: "ITEM",
      name: "Gladius",
      item: {
        itemTypeId: ships.body.id,
        fields: {
          hardpoints: [
            {
              id: "nose",
              cells: {
                hardpoint: "Nose",
                mount: "Gimbal",
                weapon: "mass-driver-s3",
              },
            },
            {
              id: "wing",
              cells: {
                hardpoint: "Left wing",
                mount: "Gimbal",
                weapon: "mass-driver-s3",
              },
            },
          ],
        },
      },
    }).expect(201);
    return { weapons: weapons.body, ships: ships.body, massDriver, gladius };
  }

  it("stores link cells as ids and computes each hardpoint's DPS and the total from the fitted weapon", async () => {
    const { massDriver } = await buildFleet();
    const gladius = await call("get", "/entities/gladius").expect(200);

    expect(gladius.body.item.fields.hardpoints).toEqual([
      {
        id: "nose",
        cells: {
          hardpoint: "Nose",
          mount: "Gimbal",
          weapon: massDriver.body.id,
        },
      },
      {
        id: "wing",
        cells: {
          hardpoint: "Left wing",
          mount: "Gimbal",
          weapon: massDriver.body.id,
        },
      },
    ]);
    expect(gladius.body.calculated).toEqual({
      hardpoints: {
        rows: {
          nose: { dps: { value: (130 * 400) / 60, display: "866.7" } },
          wing: { dps: { value: (130 * 400) / 60, display: "866.7" } },
        },
      },
      total_dps: { value: ((130 * 400) / 60) * 2, display: "1,733.3" },
    });
  });

  it("updates a ship's DPS as soon as its weapon is edited", async () => {
    await buildFleet();

    await call("patch", "/entities/mass-driver-s3", {
      item: { fields: { fire_rate: 600 } },
    }).expect(200);
    const ship = await call("get", "/entities/gladius").expect(200);

    expect(ship.body.calculated.total_dps).toEqual({
      value: 2600,
      display: "2,600.0",
    });
    expect(ship.body.calculated.hardpoints.rows.nose.dps).toEqual({
      value: 1300,
      display: "1,300.0",
    });
  });

  it("merges row changes sent by two editors who each changed a different row", async () => {
    await buildFleet();

    await call("patch", "/entities/gladius", {
      item: {
        fields: {
          hardpoints: { update: [{ id: "nose", cells: { mount: "Fixed" } }] },
        },
      },
    }).expect(200);
    await call("patch", "/entities/gladius", {
      item: {
        fields: {
          hardpoints: {
            update: [{ id: "wing", cells: { weapon: null } }],
            add: [
              { id: "tail", cells: { hardpoint: "Tail", mount: "Turret" } },
            ],
          },
        },
      },
    }).expect(200);
    const ship = await call("get", "/entities/gladius").expect(200);

    expect(
      ship.body.item.fields.hardpoints.map(
        (row: { id: string; cells: Record<string, unknown> }) => [
          row.id,
          row.cells.mount,
          row.cells.weapon ?? null,
        ],
      ),
    ).toEqual([
      ["nose", "Fixed", expect.any(String)],
      ["wing", "Gimbal", null],
      ["tail", "Turret", null],
    ]);
    expect(ship.body.calculated.total_dps.display).toBe("866.7");
  });

  it("refuses a link cell to a record of another type", async () => {
    await buildFleet();
    await call("post", "/entities", { type: "CHARACTER", name: "Vara" }).expect(
      201,
    );

    const res = await call("patch", "/entities/gladius", {
      item: {
        fields: {
          hardpoints: { update: [{ id: "nose", cells: { weapon: "vara" } }] },
        },
      },
    }).expect(400);

    expect(res.body.message).toBe(
      "Invalid custom fields: Hardpoints › Weapon links only to Ship weapons, and Vara isn't one.",
    );
  });

  it("refuses to remove a field another type's formula reads through a link, naming the formula", async () => {
    const { weapons } = await buildFleet();

    const res = await call("patch", `/entity-types/${weapons.slug}`, {
      fieldSchema: weaponFields.filter((f) => f.key !== "dps"),
    }).expect(400);

    expect(res.body.message).toBe(
      "DPS can't be removed while another type's formula reads it: Ships › Hardpoints › DPS reads Ship weapons › DPS. Change that formula first.",
    );
  });

  it("refuses a formula that reads a field the linked type doesn't have", async () => {
    const weapons = await call("post", "/entity-types", {
      name: "Ship weapons",
      fieldSchema: weaponFields,
    }).expect(201);
    const fields = shipFields(weapons.body.id);
    fields[0]!.columns![3]!.formula = "weapon.dpz";

    const res = await call("post", "/entity-types", {
      name: "Ships",
      fieldSchema: fields,
    }).expect(400);

    expect(res.body.message).toBe(
      "The formula for Hardpoints › DPS can't be saved: Unknown field: weapon.dpz. Did you mean Ship weapons › DPS?",
    );
  });

  it("describes row changes in the history as the sheet reads them, and undoes them", async () => {
    const { gladius } = await buildFleet();
    await call("patch", "/entities/gladius", {
      item: {
        fields: {
          hardpoints: {
            remove: ["wing"],
            update: [{ id: "nose", cells: { mount: "Fixed" } }],
            add: [
              {
                id: "tail",
                cells: { hardpoint: "Tail", weapon: "mass-driver-s3" },
              },
            ],
          },
        },
      },
    }).expect(200);

    const history = await call(
      "get",
      `/history?targetModel=Entity&targetId=${gladius.body.id}`,
    ).expect(200);
    const [entry] = history.body.entries;

    expect(entry.changes).toEqual([
      {
        kind: "list",
        field: "customFields.hardpoints",
        label: "Hardpoints",
        summary:
          "Hardpoints: added Tail (Mass driver S3) and removed Left wing",
        added: ["Tail (Mass driver S3)"],
        removed: ["Left wing"],
      },
      {
        kind: "value",
        field: "customFields.hardpoints.nose.mount",
        label: "Hardpoints › Nose › Mount",
        summary: "Hardpoints › Nose: Mount Gimbal → Fixed",
        before: "Gimbal",
        after: "Fixed",
      },
    ]);

    await call("post", `/history/${entry.id}/undo`).expect(200);
    const ship = await call("get", "/entities/gladius").expect(200);
    expect(
      ship.body.item.fields.hardpoints.map(
        (row: { id: string; cells: Record<string, unknown> }) => [
          row.id,
          row.cells.mount,
        ],
      ),
    ).toEqual([
      ["nose", "Gimbal"],
      ["wing", "Gimbal"],
    ]);
  });

  it("shows a dash on the wiki for a link to a record the story cutoff hides, and leaves it out of the total", async () => {
    const { weapons, massDriver } = await buildFleet();
    const late = await call("post", "/timeline", {
      name: "SPOILER Railgun forged",
      date: "0025-01-01",
      sortOrder: 1,
    }).expect(201);
    const railgun = await call("post", "/entities", {
      type: "ITEM",
      name: "SPOILER Railgun",
      statuses: [{ status: "Built", eventId: late.body.id }],
      item: {
        itemTypeId: weapons.id,
        fields: { alpha_damage: 1000, fire_rate: 60 },
      },
    }).expect(201);
    await call("patch", "/entities/gladius", {
      item: {
        fields: {
          hardpoints: {
            update: [{ id: "wing", cells: { weapon: "spoiler-railgun" } }],
          },
        },
      },
    }).expect(200);
    const workspace = await call("get", "/entities/gladius").expect(200);
    expect(workspace.body.calculated.total_dps.display).toBe("1,866.7");
    await call("put", "/timeline-config", {
      publicUntil: { date: "0020-01-01" },
    }).expect(200);

    const wiki = await request(app.getHttpServer())
      .get(`/v1/worlds/${projectSlug}/entities/gladius`)
      .expect(200);

    expect(wiki.body.item.fields.hardpoints).toEqual([
      {
        id: "nose",
        cells: {
          hardpoint: "Nose",
          mount: "Gimbal",
          weapon: massDriver.body.id,
        },
      },
      {
        id: "wing",
        cells: { hardpoint: "Left wing", mount: "Gimbal", weapon: null },
      },
    ]);
    expect(wiki.body.calculated).toEqual({
      hardpoints: {
        rows: {
          nose: { dps: { value: (130 * 400) / 60, display: "866.7" } },
          wing: { dps: { value: null, display: "" } },
        },
      },
      total_dps: { value: (130 * 400) / 60, display: "866.7" },
    });
    expect(wiki.body.fieldEntities).toEqual([
      {
        id: massDriver.body.id,
        name: "Mass driver S3",
        slug: "mass-driver-s3",
        type: "ITEM",
      },
    ]);
    expect(JSON.stringify(wiki.body)).not.toContain(railgun.body.id);
  });
});
