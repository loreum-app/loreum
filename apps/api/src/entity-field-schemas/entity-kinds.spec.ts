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

describe("Kinds of characters and locations (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let cookie: string;
  let csrf: string;
  let slug: string;
  let mcp: TestMcpClient;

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
    cookie = auth.cookie;
    csrf = auth.csrfToken;
    const project = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf)
      .send({ name: "Galaxy", visibility: "PUBLIC" })
      .expect(201);
    slug = project.body.slug;
    const key = await module
      .get(ApiKeysService)
      .create(project.body.id, auth.user.id, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    mcp = new TestMcpClient(app, `/v1/mcp/${slug}`, key.key);
  });

  function call(
    method: "get" | "put" | "post" | "patch",
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${slug}${path}`)
      .set("Cookie", cookie)
      .set("x-csrf-token", csrf);
    return body ? req.send(body) : req;
  }

  /** Droid and Clone kinds, with a droid-only field and a field for everyone. */
  async function droidSchema() {
    await call("put", "/entity-schemas/CHARACTER/kinds", {
      kinds: ["Droid", "Clone"],
    }).expect(200);
    await call("put", "/entity-schemas/CHARACTER", {
      fieldSchema: [
        { key: "homeworld", label: "Homeworld", type: "text" },
        { key: "model", label: "Model", type: "text", kind: "Droid" },
      ],
    }).expect(200);
  }

  it("gives a droid the droid fields and refuses them on a character of another kind", async () => {
    await droidSchema();

    const r2 = await call("post", "/entities", {
      type: "CHARACTER",
      name: "R2-D2",
      kind: "droid",
      character: {
        customFields: { model: "R2 astromech", homeworld: "Naboo" },
      },
    }).expect(201);
    const rex = await call("post", "/entities", {
      type: "CHARACTER",
      name: "Rex",
      kind: "Clone",
      character: { customFields: { model: "CT-7567" } },
    }).expect(400);

    expect([r2.body.kind, r2.body.character.customFields]).toEqual([
      "Droid",
      { model: "R2 astromech", homeworld: "Naboo" },
    ]);
    expect(rex.body.message).toBe(
      'Invalid custom fields: Model (model) belongs to the kind "Droid", not "Clone".',
    );
  });

  it("refuses a kind the type doesn't define, and a kind on an item", async () => {
    await droidSchema();

    const [unknown, item] = await Promise.all([
      call("post", "/entities", {
        type: "CHARACTER",
        name: "A",
        kind: "Wookiee",
      }),
      call("post", "/entities", { type: "ITEM", name: "B", kind: "Droid" }),
    ]);

    expect([unknown.status, unknown.body.message, item.status]).toEqual([
      400,
      '"Wookiee" is not a kind of character in this world. Kinds: Droid, Clone.',
      400,
    ]);
  });

  it("lists entities of one kind, or without a kind", async () => {
    await droidSchema();
    for (const [name, kind] of [
      ["R2-D2", "Droid"],
      ["C-3PO", "Droid"],
      ["Rex", "Clone"],
      ["Leia", null],
    ] as const) {
      await call("post", "/entities", { type: "CHARACTER", name, kind }).expect(
        201,
      );
    }

    const droids = await call(
      "get",
      "/entities?type=CHARACTER&kind=droid",
    ).expect(200);
    const none = await call("get", "/entities?type=CHARACTER&kind=none").expect(
      200,
    );

    expect([
      droids.body.map((e: { name: string }) => e.name),
      none.body.map((e: { name: string }) => e.name),
    ]).toEqual([["C-3PO", "R2-D2"], ["Leia"]]);
  });

  it("keeps a droid's values when its kind changes, but shows only the fields of its kind", async () => {
    await droidSchema();
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "R2-D2",
      kind: "Droid",
      character: { customFields: { model: "R2 astromech" } },
    }).expect(201);

    await call("patch", "/entities/r2-d2", { kind: null }).expect(200);
    const asNone = await request(app.getHttpServer())
      .get(`/v1/worlds/${slug}/entities/r2-d2`)
      .expect(200);
    await call("patch", "/entities/r2-d2", { kind: "Droid" }).expect(200);
    const asDroid = await request(app.getHttpServer())
      .get(`/v1/worlds/${slug}/entities/r2-d2`)
      .expect(200);

    expect({
      none: {
        kind: asNone.body.kind,
        fields: asNone.body.fieldSchema.map((f: { key: string }) => f.key),
        values: asNone.body.character.customFields,
      },
      droid: {
        kind: asDroid.body.kind,
        fields: asDroid.body.fieldSchema.map((f: { key: string }) => f.key),
        values: asDroid.body.character.customFields,
      },
    }).toEqual({
      none: { kind: null, fields: ["homeworld"], values: {} },
      droid: {
        kind: "Droid",
        fields: ["homeworld", "model"],
        values: { model: "R2 astromech" },
      },
    });
  });

  it("refuses to remove a kind that entities or fields still use", async () => {
    await droidSchema();
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "R2-D2",
      kind: "Droid",
    }).expect(201);

    const res = await call("put", "/entity-schemas/CHARACTER/kinds", {
      kinds: ["Clone"],
    }).expect(400);

    expect(res.body.message).toBe(
      'A kind in use can\'t be removed: 1 entity is of the kind "Droid"; the field "Model" belongs to "Droid". Change them first.',
    );
    expect(
      (await call("get", "/entity-schemas/CHARACTER/kinds").expect(200)).body,
    ).toEqual(["Droid", "Clone"]);
  });

  it("refuses a field of a kind the type doesn't define, and a repeated kind", async () => {
    const [field, repeated] = await Promise.all([
      call("put", "/entity-schemas/LOCATION", {
        fieldSchema: [
          { key: "yield", label: "Yield", type: "number", kind: "Superweapon" },
        ],
      }),
      call("put", "/entity-schemas/LOCATION/kinds", {
        kinds: ["Superweapon", "superweapon"],
      }),
    ]);

    expect([field.body.message, repeated.body.message]).toEqual([
      'Field "yield" belongs to the kind "Superweapon", which this type doesn\'t define. Add the kind first.',
      'The kind "superweapon" is listed twice.',
    ]);
  });

  it("sets kinds and kind fields through MCP and filters by kind", async () => {
    const schema = await mcp.run("update_entity_field_schema", {
      entityType: "LOCATION",
      kinds: ["Superweapon"],
      fieldSchema: [
        { key: "yield", label: "Yield", type: "number", kind: "Superweapon" },
      ],
    });
    const created = await mcp.run("create_entity", {
      type: "LOCATION",
      name: "Death Star",
      kind: "Superweapon",
      location: { customFields: { yield: 1 } },
    });
    await mcp.run("create_entity", { type: "LOCATION", name: "Tatooine" });
    const read = await mcp.run<{
      kinds: string[];
      fieldSchema: { key: string; kind?: string }[];
    }>("get_entity_field_schema", { entityType: "LOCATION" });
    const listed = await mcp.run<{ name: string }[]>("list_entities", {
      type: "LOCATION",
      kind: "Superweapon",
    });

    expect([schema.ok, created.ok]).toEqual([true, true]);
    expect(read.data).toEqual({
      kinds: ["Superweapon"],
      fieldSchema: [
        { key: "yield", label: "Yield", type: "number", kind: "Superweapon" },
      ],
      showSheetOnWiki: true,
    });
    expect(listed.data.map((e) => e.name)).toEqual(["Death Star"]);
  });

  it("refuses none as a kind name, since it filters for entities without a kind", async () => {
    const res = await call("put", "/entity-schemas/CHARACTER/kinds", {
      kinds: ["Droid", "None"],
    }).expect(400);

    expect(res.body.message).toBe(
      '"none" can\'t be a kind: it filters lists for entities without one.',
    );
  });

  it("saves kinds and fields as one history entry, and saves neither when the result is invalid", async () => {
    await call("put", "/entity-schemas/CHARACTER", {
      kinds: ["Droid"],
      fieldSchema: [
        { key: "model", label: "Model", type: "text", kind: "Droid" },
      ],
    }).expect(200);
    const entries = await call(
      "get",
      "/history?targetModel=EntityFieldSchema&targetId=CHARACTER",
    ).expect(200);

    const refused = await call("put", "/entity-schemas/CHARACTER", {
      kinds: ["Clone"],
      fieldSchema: [
        { key: "model", label: "Model", type: "text", kind: "Droid" },
        { key: "number", label: "Number", type: "text", kind: "Clone" },
      ],
    }).expect(400);
    const after = await call("get", "/entity-schemas/CHARACTER").expect(200);
    const kinds = await call("get", "/entity-schemas/CHARACTER/kinds").expect(
      200,
    );

    expect({
      entries: entries.body.entries.length,
      refused: refused.body.message,
      fields: after.body.map((f: { key: string }) => f.key),
      kinds: kinds.body,
    }).toEqual({
      entries: 1,
      refused:
        'A kind in use can\'t be removed: the field "Model" belongs to "Droid". Change them first.',
      fields: ["model"],
      kinds: ["Droid"],
    });
  });

  it("refuses to undo a kinds change while entities have a kind it would remove", async () => {
    await call("put", "/entity-schemas/CHARACTER/kinds", {
      kinds: ["Droid"],
    }).expect(200);
    await call("put", "/entity-schemas/CHARACTER/kinds", {
      kinds: ["Droid", "Clone"],
    }).expect(200);
    await call("post", "/entities", {
      type: "CHARACTER",
      name: "Rex",
      kind: "Clone",
    }).expect(201);
    const history = await call(
      "get",
      "/history?targetModel=EntityFieldSchema&targetId=CHARACTER",
    ).expect(200);

    const res = await call(
      "post",
      `/history/${history.body.entries[0].id}/undo`,
    ).expect(409);
    const kinds = await call("get", "/entity-schemas/CHARACTER/kinds").expect(
      200,
    );

    expect([res.body.message, kinds.body]).toEqual([
      "This change can't be undone: it would remove kinds that entities still have: Rex (Clone). Change their kind first.",
      ["Droid", "Clone"],
    ]);
  });
});
