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
import { backfillReferences } from "./backfill";

type Method = "get" | "post" | "patch" | "put" | "delete";

describe("References in body text (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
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
    authCookie = auth.cookie;
    csrfToken = auth.csrfToken;
    const res = await request(app.getHttpServer())
      .post("/v1/projects")
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken)
      .send({ name: "Ashen Reach" });
    projectSlug = res.body.slug;
    projectId = res.body.id;
  });

  function call(method: Method, path: string, body?: object) {
    const req = request(app.getHttpServer())
      [method](`/v1/projects/${projectSlug}${path}`)
      .set("Cookie", authCookie)
      .set("x-csrf-token", csrfToken);
    return body ? req.send(body) : req;
  }

  async function entity(type: string, name: string, fields: object = {}) {
    const res = await call("post", "/entities", {
      type,
      name,
      ...fields,
    }).expect(201);
    return res.body as { id: string; slug: string; name: string };
  }

  async function backlinks(targetModel: string, targetId: string) {
    const res = await call(
      "get",
      `/references/backlinks?targetModel=${targetModel}&targetId=${targetId}`,
    ).expect(200);
    return res.body as {
      source: { model: string; title: string };
      mentions: { field: string; snippet: string }[];
    }[];
  }

  async function description(slug: string) {
    const res = await call("get", `/entities/${slug}`).expect(200);
    return res.body.description as string;
  }

  it("indexes references when text is written and drops them when it changes", async () => {
    const kael = await entity("CHARACTER", "Kael");
    const ilsa = await entity("CHARACTER", "Ilsa Vane", {
      description: "Apprenticed to [[Kael]] at nine.",
    });

    expect(await backlinks("Entity", kael.id)).toEqual([
      {
        source: expect.objectContaining({
          model: "Entity",
          title: "Ilsa Vane",
        }),
        mentions: [
          { field: "description", snippet: "Apprenticed to [[Kael]] at nine." },
        ],
      },
    ]);

    await call("patch", `/entities/${ilsa.slug}`, {
      description: "She works alone now.",
    }).expect(200);
    expect(await backlinks("Entity", kael.id)).toEqual([]);
  });

  it("shows references written in secrets to the owner but never on the public wiki", async () => {
    const kael = await entity("CHARACTER", "Kael");
    await entity("CHARACTER", "Ilsa Vane", {
      description: "She trusts [[Kael]].",
      secrets: "[[Kael]] is her father.",
    });
    await call("patch", "", { visibility: "PUBLIC" }).expect(200);

    const owner = await backlinks("Entity", kael.id);
    expect(owner[0]!.mentions.map((m) => m.field)).toEqual([
      "description",
      "secrets",
    ]);

    const publicRes = await request(app.getHttpServer())
      .get(
        `/v1/worlds/${projectSlug}/references/backlinks?targetModel=Entity&targetId=${kael.id}`,
      )
      .expect(200);
    expect(publicRes.body).toEqual([
      {
        source: expect.objectContaining({ title: "Ilsa Vane" }),
        mentions: [{ field: "description", snippet: "She trusts [[Kael]]." }],
      },
    ]);
    expect(JSON.stringify(publicRes.body)).not.toContain("father");
  });

  it("never serves backlinks for a private world", async () => {
    const kael = await entity("CHARACTER", "Kael");
    await request(app.getHttpServer())
      .get(
        `/v1/worlds/${projectSlug}/references/backlinks?targetModel=Entity&targetId=${kael.id}`,
      )
      .expect(404);
  });

  it("rewrites every reference to a renamed entity, keeping prefixes and labels", async () => {
    const kael = await entity("CHARACTER", "Kael");
    const ilsa = await entity("CHARACTER", "Ilsa Vane", {
      description: "Apprenticed to [[Kael]]; see also [[Saltmere]].",
    });
    await call("post", "/lore", {
      title: "The Forge",
      content: "Run by [[Character:Kael|the smith]].",
    }).expect(201);
    const event = await call("post", "/timeline", {
      name: "The Long Night",
      date: "Year 1180",
      sortOrder: 1,
      description: "[[kael]] lit the beacons.",
    }).expect(201);

    await call("patch", `/entities/${kael.slug}`, {
      name: "Kael Ashborn",
    }).expect(200);

    expect(await description(ilsa.slug)).toBe(
      "Apprenticed to [[Kael Ashborn]]; see also [[Saltmere]].",
    );
    const lore = await call("get", "/lore/the-forge").expect(200);
    expect(lore.body.content).toBe(
      "Run by [[Character:Kael Ashborn|the smith]].",
    );
    const ev = await call("get", `/timeline/${event.body.id}`).expect(200);
    expect(ev.body.description).toBe("[[Kael Ashborn]] lit the beacons.");

    expect(
      (await backlinks("Entity", kael.id)).map((b) => b.source.title).sort(),
    ).toEqual(["Ilsa Vane", "The Forge", "The Long Night"]);
  });

  it("lists an article's infobox value as a backlink, on the public wiki too", async () => {
    const saltmere = await entity("LOCATION", "Saltmere");
    await call("post", "/lore", {
      title: "The Ember Choir",
      content: "A choir that sings at dusk.",
      infobox: [
        { label: "Founded", value: "Year 412" },
        { label: "Seat", value: "The caldera above [[Saltmere]]" },
      ],
    }).expect(201);
    await call("patch", "", { visibility: "PUBLIC" }).expect(200);

    const expected = [
      {
        source: expect.objectContaining({
          model: "LoreArticle",
          title: "The Ember Choir",
        }),
        mentions: [
          { field: "infobox.1", snippet: "The caldera above [[Saltmere]]" },
        ],
      },
    ];
    expect(await backlinks("Entity", saltmere.id)).toEqual(expected);
    const publicRes = await request(app.getHttpServer())
      .get(
        `/v1/worlds/${projectSlug}/references/backlinks?targetModel=Entity&targetId=${saltmere.id}`,
      )
      .expect(200);
    expect(publicRes.body).toEqual(expected);
  });

  it("rewrites a reference in an infobox value when its target is renamed, leaving other facts alone", async () => {
    const saltmere = await entity("LOCATION", "Saltmere");
    await call("post", "/lore", {
      title: "The Ember Choir",
      content: "They sing over [[Saltmere]].",
      infobox: [
        { label: "Founded", value: "Year 412" },
        { label: "Seat", value: "Above [[Saltmere|the old port]]" },
      ],
    }).expect(201);

    await call("patch", `/entities/${saltmere.slug}`, {
      name: "Saltmere Deep",
    }).expect(200);

    const lore = await call("get", "/lore/the-ember-choir").expect(200);
    expect({
      content: lore.body.content,
      infobox: lore.body.infobox,
    }).toEqual({
      content: "They sing over [[Saltmere Deep]].",
      infobox: [
        { label: "Founded", value: "Year 412" },
        { label: "Seat", value: "Above [[Saltmere Deep|the old port]]" },
      ],
    });
    expect(
      (await backlinks("Entity", saltmere.id))[0]!.mentions.map((m) => m.field),
    ).toEqual(["content", "infobox.1"]);
  });

  it("leaves an ambiguous reference alone on rename but rewrites a prefixed one", async () => {
    const rook = await entity("CHARACTER", "Rook");
    await entity("LOCATION", "Rook");
    const scout = await entity("CHARACTER", "Scout", {
      description: "Meet at [[Rook]], ask for [[Character:Rook]].",
    });

    await call("patch", `/entities/${rook.slug}`, { name: "Rook Vale" }).expect(
      200,
    );

    expect(await description(scout.slug)).toBe(
      "Meet at [[Rook]], ask for [[Character:Rook Vale]].",
    );
  });

  it("renaming a custom type rewrites the prefix of references that used it", async () => {
    const type = await call("post", "/entity-types", { name: "Spell" }).expect(
      201,
    );
    await entity("ITEM", "Fireball", { item: { itemTypeId: type.body.id } });
    const mage = await entity("CHARACTER", "Mage", {
      description: "Casts [[Spell:Fireball|fire]].",
    });

    await call("patch", `/entity-types/${type.body.slug}`, {
      name: "Charm",
    }).expect(200);

    expect(await description(mage.slug)).toBe("Casts [[Charm:Fireball|fire]].");
  });

  async function renameEntry(targetId: string) {
    const res = await call(
      "get",
      `/history?targetModel=Entity&targetId=${targetId}`,
    ).expect(200);
    return res.body.entries[0] as { id: string; operation: string };
  }

  it("undoing a rename puts back the name and every rewritten reference", async () => {
    const kael = await entity("CHARACTER", "Kael");
    const ilsa = await entity("CHARACTER", "Ilsa Vane", {
      description: "Apprenticed to [[Kael]].",
    });
    await call("post", "/lore", {
      title: "The Forge",
      content: "Run by [[Kael|the smith]].",
    }).expect(201);
    await call("patch", `/entities/${kael.slug}`, {
      name: "Kael Ashborn",
    }).expect(200);

    const entry = await renameEntry(kael.id);
    await call("post", `/history/${entry.id}/undo`).expect(200);

    const restored = await prisma.entity.findUniqueOrThrow({
      where: { id: kael.id },
    });
    expect(restored.name).toBe("Kael");
    expect(await description(ilsa.slug)).toBe("Apprenticed to [[Kael]].");
    const lore = await call("get", "/lore/the-forge").expect(200);
    expect(lore.body.content).toBe("Run by [[Kael|the smith]].");
    expect((await backlinks("Entity", kael.id)).length).toBe(2);
  });

  it("refuses to undo a rename when a rewritten record changed since, naming it", async () => {
    const kael = await entity("CHARACTER", "Kael");
    const ilsa = await entity("CHARACTER", "Ilsa Vane", {
      description: "Apprenticed to [[Kael]].",
    });
    await call("patch", `/entities/${kael.slug}`, {
      name: "Kael Ashborn",
    }).expect(200);
    await call("patch", `/entities/${ilsa.slug}`, {
      description: "Apprenticed to [[Kael Ashborn]], then left.",
    }).expect(200);

    const entry = await renameEntry(kael.id);
    const res = await call("post", `/history/${entry.id}/undo`).expect(409);

    expect(res.body.message).toBe(
      "This rename can't be undone: \"Ilsa Vane\" changed after the rename, so its links can't be put back safely. Undo that change first.",
    );
    const still = await prisma.entity.findUniqueOrThrow({
      where: { id: kael.id },
    });
    expect(still.name).toBe("Kael Ashborn");
    expect(await description(ilsa.slug)).toBe(
      "Apprenticed to [[Kael Ashborn]], then left.",
    );
  });

  it("leaves references to a deleted entity unresolved and lists them", async () => {
    const kael = await entity("CHARACTER", "Kael");
    const ilsa = await entity("CHARACTER", "Ilsa Vane", {
      description: "Apprenticed to [[Kael]].",
    });
    await call("delete", `/entities/${kael.slug}`).expect(204);

    expect(await description(ilsa.slug)).toBe("Apprenticed to [[Kael]].");
    const res = await call("get", "/references/unresolved").expect(200);
    expect(res.body).toEqual([
      {
        source: expect.objectContaining({
          model: "Entity",
          title: "Ilsa Vane",
        }),
        references: [
          {
            field: "description",
            target: "Kael",
            label: null,
            isPrivate: false,
            status: "unresolved",
            candidates: [],
            suggestions: [],
          },
        ],
      },
    ]);
  });

  it("reports a name shared by two records as ambiguous, with both candidates", async () => {
    await entity("CHARACTER", "Rook");
    await entity("LOCATION", "Rook");

    const res = await call(
      "get",
      "/references/resolve?target=Rook&target=Location:Rook",
    ).expect(200);

    expect(res.body.Rook.status).toBe("ambiguous");
    expect(
      res.body.Rook.candidates.map((c: { kind: string }) => c.kind).sort(),
    ).toEqual(["CHARACTER", "LOCATION"]);
    expect(res.body["Location:Rook"]).toMatchObject({
      status: "resolved",
      target: { name: "Rook", kind: "LOCATION" },
    });
  });

  async function event(name: string) {
    const res = await call("post", "/timeline", {
      name,
      date: "Year 12",
      sortOrder: 1,
    }).expect(201);
    return res.body as { id: string; name: string };
  }

  async function resolve(...targets: string[]) {
    const query = targets
      .map((t) => `target=${encodeURIComponent(t)}`)
      .join("&");
    const res = await call("get", `/references/resolve?${query}`).expect(200);
    return res.body as Record<
      string,
      {
        status: string;
        target?: { id: string; name: string };
        suggestions?: { name: string }[];
      }
    >;
  }

  it("resolves the name in a trailing parenthesis to its record, on the public wiki too", async () => {
    const purge = await event("The Jedi Purge (Order 66)");

    expect(await resolve("Order 66", "Event:order 66")).toMatchObject({
      "Order 66": { status: "resolved", target: { id: purge.id } },
      "Event:order 66": { status: "resolved", target: { id: purge.id } },
    });

    await call("patch", "", { visibility: "PUBLIC" }).expect(200);
    const pub = await request(app.getHttpServer())
      .get(`/v1/worlds/${projectSlug}/references/resolve?target=Order%2066`)
      .expect(200);
    expect(pub.body["Order 66"]).toMatchObject({
      status: "resolved",
      target: { id: purge.id },
    });
  });

  it("moves a parenthetical-name link to a record later created with that whole name", async () => {
    const purge = await event("The Jedi Purge (Order 66)");
    const before = (await resolve("Order 66"))["Order 66"];

    const order = await entity("ITEM", "Order 66");
    const after = (await resolve("Order 66"))["Order 66"];

    expect([before, after]).toMatchObject([
      { status: "resolved", target: { id: purge.id } },
      { status: "resolved", target: { id: order.id } },
    ]);
  });

  it("prefers a record with the whole name over another record's parenthetical name", async () => {
    await event("The Jedi Purge (Order 66)");
    const order = await entity("ITEM", "Order 66");

    expect((await resolve("Order 66"))["Order 66"]).toMatchObject({
      status: "resolved",
      target: { id: order.id },
    });
  });

  it("lists a reference by parenthetical name as a backlink of its record", async () => {
    const purge = await event("The Jedi Purge (Order 66)");
    await entity("CHARACTER", "Cody", {
      description: "Carried out [[Order 66]].",
    });

    expect(await backlinks("TimelineEvent", purge.id)).toEqual([
      expect.objectContaining({
        source: expect.objectContaining({ model: "Entity", title: "Cody" }),
      }),
    ]);
  });

  it("suggests records with a similar name for a reference that names nothing, closest first", async () => {
    await event("Execute Order 66");
    await entity("LOCATION", "Order 66 Memorial Hall");
    await entity("CHARACTER", "Kael");

    const res = await resolve("Order 66", "Battle of Kael Ridge");

    expect(res["Order 66"]).toEqual({
      status: "unresolved",
      suggestions: [
        expect.objectContaining({ name: "Execute Order 66" }),
        expect.objectContaining({ name: "Order 66 Memorial Hall" }),
      ],
    });
    expect(res["Battle of Kael Ridge"]).toEqual({
      status: "unresolved",
      suggestions: [expect.objectContaining({ name: "Kael" })],
    });
  });

  it("keeps suggestions within a type prefix and off the public wiki", async () => {
    await event("Execute Order 66");
    await entity("LOCATION", "Order 66 Memorial Hall");

    expect((await resolve("Location:Order 66"))["Location:Order 66"]).toEqual({
      status: "unresolved",
      suggestions: [
        expect.objectContaining({ name: "Order 66 Memorial Hall" }),
      ],
    });

    await call("patch", "", { visibility: "PUBLIC" }).expect(200);
    const pub = await request(app.getHttpServer())
      .get(`/v1/worlds/${projectSlug}/references/resolve?target=Order%2066`)
      .expect(200);
    expect(pub.body["Order 66"]).toEqual({ status: "unresolved" });
  });

  it("suggests for at most 20 unresolved names per request, skipping names under three characters or over 200", async () => {
    const long = Array.from(
      { length: 25 },
      (_, i) => `ghost${String(i + 1).padStart(2, "0")}`,
    );
    // One event whose name contains every written name, so every name that
    // gets suggestions gets this one.
    const crowd = await event(["gx", "z", ...long].join(" "));
    // Contains the name Kael as a word, but is longer than any name can be.
    await entity("CHARACTER", "Kael");
    const overlong = `Kael ${"x".repeat(200)}`;

    const res = await resolve(overlong, "gx", "z", ...long);

    const suggested = Object.entries(res)
      .filter(([, r]) => r.suggestions?.length)
      .map(([target, r]) => [target, r.suggestions!.map((s) => s.name)]);
    expect(suggested).toEqual(
      long.slice(0, 20).map((target) => [target, [crowd.name]]),
    );
    expect([overlong, "gx", "z", ...long.slice(20)].map((t) => res[t])).toEqual(
      Array(8).fill({ status: "unresolved", suggestions: [] }),
    );
  });

  it("reindexes a source record when undo brings it back", async () => {
    const kael = await entity("CHARACTER", "Kael");
    const ilsa = await entity("CHARACTER", "Ilsa Vane", {
      description: "Apprenticed to [[Kael]].",
    });
    await call("delete", `/entities/${ilsa.slug}`).expect(204);
    expect(await backlinks("Entity", kael.id)).toEqual([]);

    const entry = await renameEntry(ilsa.id);
    expect(entry.operation).toBe("DELETE");
    await call("post", `/history/${entry.id}/undo`).expect(200);

    expect(
      (await backlinks("Entity", kael.id)).map((b) => b.source.title),
    ).toEqual(["Ilsa Vane"]);
  });

  it("backfills existing content once, however often it runs", async () => {
    const kael = await entity("CHARACTER", "Kael");
    await prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Old Entry",
        slug: "old-entry",
        description: "Written before references existed: [[Kael]].",
      },
    });
    expect(await backlinks("Entity", kael.id)).toEqual([]);

    await backfillReferences(prisma);
    await backfillReferences(prisma);

    expect(
      await prisma.contentReference.count({
        where: { projectId, target: "Kael" },
      }),
    ).toBe(1);
    expect(
      (await backlinks("Entity", kael.id)).map((b) => b.source.title),
    ).toEqual(["Old Entry"]);
  });
});
