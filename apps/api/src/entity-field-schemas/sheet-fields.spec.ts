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
 * Sheet value types: dice, pools, calculated fields, and number formats, in
 * the schema, in writes, and on every read path.
 */

// prepareFieldSchema reads the database only to resolve entity_ref targets,
// which none of these schemas have.
const noLookups = {} as Prisma.TransactionClient;

/** The message prepareFieldSchema refuses a schema with. */
async function refusal(
  fields: FieldDefinition[],
  kinds: string[] = [],
): Promise<string> {
  try {
    await prepareFieldSchema(noLookups, "project", fields, [], kinds);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("The schema was saved");
}

function mergeRefusal(
  schema: FieldDefinition[],
  current: Record<string, unknown>,
  changes: Record<string, unknown>,
): string {
  try {
    mergeCustomFields(schema, current, changes);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("The values were merged");
}

const attackFields: FieldDefinition[] = [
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
];

describe("sheet field schemas", () => {
  it("saves dice, pools, calculated fields, and number formats, with formulas trimmed", async () => {
    const saved = await prepareFieldSchema(
      noLookups,
      "project",
      [
        { key: "damage", label: "Damage", type: "dice" },
        { key: "stamina", label: "Stamina", type: "number" },
        {
          key: "health",
          label: "Health",
          type: "pool",
          maxFormula: " stamina * 20 ",
          poolStyle: "bar",
        },
        {
          key: "crit",
          label: "Critical strike",
          type: "number",
          format: "percent",
          decimals: 1,
        },
        {
          key: "strength",
          label: "Strength",
          type: "number",
          display: "box",
          boxNote: "strength_modifier",
        },
        {
          key: "strength_modifier",
          label: "Strength modifier",
          type: "calculated",
          formula: "floor((strength - 10) / 2)",
          format: "signed",
        },
      ],
      [],
    );
    expect(saved[2]).toEqual({
      key: "health",
      label: "Health",
      type: "pool",
      maxFormula: "stamina * 20",
      poolStyle: "bar",
    });
    expect(saved.map((f) => f.key)).toEqual([
      "damage",
      "stamina",
      "health",
      "crit",
      "strength",
      "strength_modifier",
    ]);
  });

  it("refuses a formula with a syntax error", async () => {
    expect(
      await refusal([
        ...attackFields.slice(0, 3),
        { key: "dps", label: "DPS", type: "calculated", formula: "damage *" },
      ]),
    ).toBe("The formula for DPS can't be saved: The formula ends too early.");
  });

  it("refuses a formula that names an unknown field, suggesting the closest", async () => {
    expect(
      await refusal([
        ...attackFields.slice(0, 3),
        {
          key: "dps",
          label: "DPS",
          type: "calculated",
          formula: "damage * hits / cooldwn",
        },
      ]),
    ).toBe(
      "The formula for DPS can't be saved: Unknown field: cooldwn. Did you mean Cooldown?",
    );
  });

  it("refuses formulas that use each other in a loop, naming the loop by labels", async () => {
    expect(
      await refusal([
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
    ).toBe(
      "These formulas use each other in a loop: DPS uses Attack speed, which uses DPS.",
    );
  });

  it("refuses a pool maximum formula that names an unknown field", async () => {
    expect(
      await refusal([
        {
          key: "wounds_left",
          label: "Wounds left",
          type: "pool",
          maxFormula: "wonds",
        },
      ]),
    ).toBe(
      "The formula for Wounds left maximum can't be saved: Unknown field: wonds.",
    );
  });

  it("refuses a formula over 500 characters", async () => {
    expect(
      await refusal([
        {
          key: "total",
          label: "Total",
          type: "calculated",
          formula: `1${" + 1".repeat(125)}`,
        },
      ]),
    ).toBe(
      "The formula for Total can't be saved: A formula can be at most 500 characters; this one has 501.",
    );
  });

  it("refuses a field without a kind that reads a field of one kind", async () => {
    expect(
      await refusal(
        [
          {
            key: "psionics",
            label: "Psionics",
            type: "number",
            kind: "Protoss",
          },
          {
            key: "power",
            label: "Power",
            type: "calculated",
            formula: "psionics * 2",
          },
        ],
        ["Protoss"],
      ),
    ).toBe(
      'The formula for Power can\'t be saved: Psionics belongs to the kind "Protoss", so Power must belong to it too.',
    );
  });

  it("refuses a calculated field without a formula", async () => {
    expect(
      await refusal([{ key: "dps", label: "DPS", type: "calculated" }]),
    ).toBe(
      'Field "dps" is a calculated field and needs a formula, such as damage * hits / cooldown.',
    );
  });

  it("refuses the 0.12 options, naming their replacements", async () => {
    expect(
      await refusal([
        {
          key: "strength",
          label: "Strength",
          type: "number",
          abilityModifier: true,
        },
      ]),
    ).toBe(
      'Field "strength" uses abilityModifier, which is no longer supported. Use display "box" with a boxNote naming a calculated field, such as strength_modifier with the formula floor((strength - 10) / 2).',
    );
    expect(
      await refusal([
        { key: "parry", label: "Parry", type: "number", signed: true },
      ]),
    ).toBe(
      'Field "parry" uses signed, which is no longer supported. Use format "signed" instead.',
    );
  });

  it("refuses options on types they don't apply to", async () => {
    expect(
      await refusal([{ key: "hp", label: "HP", type: "number", formula: "1" }]),
    ).toBe(
      'Field "hp" is a number field; formula only applies to calculated fields.',
    );
    expect(
      await refusal([
        { key: "hp", label: "HP", type: "number", poolStyle: "pips" },
      ]),
    ).toBe(
      'Field "hp" is a number field; poolStyle only applies to pool fields.',
    );
    expect(
      await refusal([
        { key: "name", label: "Name", type: "text", decimals: 1 },
      ]),
    ).toBe(
      'Field "name" is a text field; decimals only applies to number, calculated, or pool fields.',
    );
  });

  it("refuses more than six decimals", async () => {
    expect(
      await refusal([{ key: "hp", label: "HP", type: "number", decimals: 7 }]),
    ).toBe('Field "hp" shows 7 decimals; choose a whole number from 0 to 6.');
  });

  describe("box notes", () => {
    const modifier: FieldDefinition = {
      key: "strength_modifier",
      label: "Strength modifier",
      type: "calculated",
      formula: "floor((strength - 10) / 2)",
    };

    it("refuses a box note on a field not shown as a box", async () => {
      expect(
        await refusal([
          {
            key: "strength",
            label: "Strength",
            type: "number",
            boxNote: "strength_modifier",
          },
          modifier,
        ]),
      ).toBe(
        'Field "strength" has a boxNote but isn\'t shown as a box; set display to "box".',
      );
    });

    it("refuses a box note that names a missing or stored field", async () => {
      expect(
        await refusal([
          {
            key: "strength",
            label: "Strength",
            type: "number",
            display: "box",
            boxNote: "str_mod",
          },
        ]),
      ).toBe(
        'Field "strength" has the box note "str_mod", which is not a field of this type.',
      );
      expect(
        await refusal([
          {
            key: "strength",
            label: "Strength",
            type: "number",
            display: "box",
            boxNote: "level",
          },
          { key: "level", label: "Level", type: "number" },
        ]),
      ).toBe(
        'Field "strength" has the box note "level", which is a number field; a box note must be a calculated field.',
      );
    });

    it("refuses a box note of another kind", async () => {
      expect(
        await refusal(
          [
            {
              key: "strength",
              label: "Strength",
              type: "number",
              display: "box",
              boxNote: "strength_modifier",
            },
            { ...modifier, kind: "Hero" },
          ],
          ["Hero"],
        ),
      ).toBe(
        'Field "strength" has the box note "strength_modifier", which belongs to the kind "Hero"; a box note must belong to the same kind as its box.',
      );
    });
  });
});

describe("sheet field values", () => {
  const pool: FieldDefinition = {
    key: "hit_points",
    label: "Hit points",
    type: "pool",
  };

  it("merges a pool change over the stored pool", () => {
    expect(
      mergeCustomFields(
        [pool],
        { hit_points: { current: 45, max: 45 } },
        { hit_points: { current: 20 } },
      ),
    ).toEqual({ hit_points: { current: 20, max: 45 } });
  });

  it("refuses a pool current above its maximum, naming both numbers", () => {
    expect(
      mergeRefusal(
        [pool],
        { hit_points: { current: 45, max: 45 } },
        {
          hit_points: { current: 50 },
        },
      ),
    ).toBe(
      "Invalid custom fields: Hit points (hit_points) current (50) is above its maximum (45).",
    );
  });

  it("refuses a pool without a maximum, a negative current, or other parts", () => {
    expect(mergeRefusal([pool], {}, { hit_points: { current: 3 } })).toBe(
      'Invalid custom fields: Hit points (hit_points) needs a max, such as { "current": 31, "max": 45 }.',
    );
    expect(
      mergeRefusal([pool], {}, { hit_points: { current: -1, max: 4 } }),
    ).toBe(
      "Invalid custom fields: Hit points (hit_points) current must be 0 or more, got -1.",
    );
    expect(
      mergeRefusal([pool], {}, { hit_points: { current: 1, max: 4, temp: 2 } }),
    ).toBe(
      'Invalid custom fields: Hit points (hit_points) takes only current and max, got "temp".',
    );
  });

  it("refuses more than 30 tick boxes", () => {
    const slots: FieldDefinition = {
      key: "slots",
      label: "Spell slots",
      type: "pool",
      poolStyle: "pips",
    };
    expect(mergeRefusal([slots], {}, { slots: { current: 2, max: 31 } })).toBe(
      "Invalid custom fields: Spell slots (slots) shows tick boxes, so its max can be at most 30, got 31.",
    );
  });

  describe("a pool with a calculated maximum", () => {
    const schema: FieldDefinition[] = [
      { key: "wounds", label: "Wounds", type: "number" },
      {
        key: "wounds_left",
        label: "Wounds left",
        type: "pool",
        maxFormula: "wounds",
      },
    ];

    it("stores only the current value", () => {
      expect(
        mergeCustomFields(
          schema,
          { wounds: 2 },
          { wounds_left: { current: 2 } },
        ),
      ).toEqual({ wounds: 2, wounds_left: { current: 2 } });
    });

    it("checks the current value against the maximum the merged values give", () => {
      expect(
        mergeCustomFields(
          schema,
          { wounds: 2 },
          {
            wounds: 3,
            wounds_left: { current: 3 },
          },
        ),
      ).toEqual({ wounds: 3, wounds_left: { current: 3 } });
      expect(
        mergeRefusal(schema, { wounds: 2 }, { wounds_left: { current: 3 } }),
      ).toBe(
        "Invalid custom fields: Wounds left (wounds_left) current (3) is above its maximum (2).",
      );
    });

    it("refuses a maximum sent for it", () => {
      expect(
        mergeRefusal(schema, {}, { wounds_left: { current: 1, max: 2 } }),
      ).toBe(
        "Invalid custom fields: Wounds left (wounds_left) has a calculated maximum (wounds); send only current.",
      );
    });
  });

  it("refuses a value for a calculated field, naming what it is calculated from", () => {
    expect(mergeRefusal(attackFields, {}, { dps: 18.6 })).toBe(
      "Invalid custom fields: DPS is calculated from Damage, Hits, and Cooldown; change those instead.",
    );
  });

  it("stores dice trimmed and refuses text that isn't a dice expression", () => {
    const dice: FieldDefinition = {
      key: "damage",
      label: "Damage",
      type: "dice",
    };
    expect(mergeCustomFields([dice], {}, { damage: " D6+1 " })).toEqual({
      damage: "D6+1",
    });
    expect(mergeRefusal([dice], {}, { damage: "2d" })).toBe(
      'Invalid custom fields: Damage (damage) must be a dice expression such as 2d6+1, D6, or 3, got "2d".',
    );
  });
});

describe("Sheet fields (integration)", () => {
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
      .send({ name: "Sheet World" });
    projectSlug = res.body.slug;
    await call("put", "/entity-schemas/character", {
      fieldSchema: characterSheet,
    }).expect(200);
  });

  function call(
    method: "get" | "post" | "patch" | "put",
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  const characterSheet: FieldDefinition[] = [
    { key: "stamina", label: "Stamina", type: "number", placement: "sheet" },
    {
      key: "health",
      label: "Health",
      type: "pool",
      maxFormula: "stamina * 20",
      placement: "sheet",
    },
    { key: "mana", label: "Mana", type: "pool", placement: "sheet" },
    {
      key: "spell_power",
      label: "Spell power",
      type: "calculated",
      formula: "mana.max / 100",
      decimals: 1,
      placement: "sheet",
    },
    {
      key: "mana_per_stamina",
      label: "Mana per stamina",
      type: "calculated",
      formula: "mana / stamina",
      placement: "sheet",
    },
  ];

  async function createMage() {
    return call("post", "/entities", {
      type: "CHARACTER",
      name: "Jaina",
      character: {
        customFields: {
          stamina: 9200,
          health: { current: 184000 },
          mana: { current: 250000, max: 250000 },
        },
      },
    }).expect(201);
  }

  it("returns calculated values with the record and recomputes them after an edit", async () => {
    await createMage();
    const first = await call("get", "/entities/jaina").expect(200);
    expect(first.body.calculated).toEqual({
      health: { max: { value: 184000, display: "184,000" } },
      spell_power: { value: 2500, display: "2,500.0" },
      mana_per_stamina: { value: 250000 / 9200, display: "27.173913" },
    });

    const read = await call("patch", "/entities/jaina", {
      character: { customFields: { stamina: 0 } },
    }).expect(200);
    expect(read.body.calculated.mana_per_stamina).toEqual({
      value: null,
      display: "",
      error: "Stamina is 0, so Mana can't be divided by it.",
    });
    expect(read.body.calculated.health).toEqual({
      max: { value: 0, display: "0" },
    });
    // Nothing calculated is stored.
    expect(read.body.character.customFields).toEqual({
      stamina: 0,
      health: { current: 184000 },
      mana: { current: 250000, max: 250000 },
    });
  });

  it("merges a pool's current value and refuses one above its maximum, storing nothing", async () => {
    await createMage();

    await call("patch", "/entities/jaina", {
      character: { customFields: { mana: { current: 1000 } } },
    }).expect(200);
    const refused = await call("patch", "/entities/jaina", {
      character: { customFields: { mana: { current: 300000 } } },
    }).expect(400);

    expect(refused.body.message).toBe(
      "Invalid custom fields: Mana (mana) current (300000) is above its maximum (250000).",
    );
    const read = await call("get", "/entities/jaina").expect(200);
    expect(read.body.character.customFields.mana).toEqual({
      current: 1000,
      max: 250000,
    });
  });

  it("refuses a value for a calculated field", async () => {
    await createMage();

    const res = await call("patch", "/entities/jaina", {
      character: { customFields: { spell_power: 9000 } },
    }).expect(400);

    expect(res.body.message).toBe(
      "Invalid custom fields: Spell power is calculated from Mana; change those instead.",
    );
  });

  it("describes a pool change in the history as the sheet shows it", async () => {
    const created = await createMage();
    await call("patch", "/entities/jaina", {
      character: { customFields: { mana: { current: 1000 } } },
    }).expect(200);

    const history = await call(
      "get",
      `/history?targetModel=Entity&targetId=${created.body.id}`,
    ).expect(200);

    expect(history.body.entries[0].changes).toEqual([
      {
        kind: "value",
        field: "customFields.mana",
        label: "Mana",
        summary: "Changed mana from 250,000 / 250,000 to 1,000 / 250,000",
        before: "250,000 / 250,000",
        after: "1,000 / 250,000",
      },
    ]);
  });

  it("returns calculated values on the public wiki", async () => {
    await createMage();
    await prisma.project.update({
      where: { slug: projectSlug },
      data: { visibility: "PUBLIC" },
    });

    const res = await request(app.getHttpServer())
      .get(`/v1/worlds/${projectSlug}/entities/jaina`)
      .expect(200);

    expect(res.body.calculated).toEqual({
      health: { max: { value: 184000, display: "184,000" } },
      spell_power: { value: 2500, display: "2,500.0" },
      mana_per_stamina: { value: 250000 / 9200, display: "27.173913" },
    });
  });
});
