import type { Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import request from "supertest";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { SEARCH_TOO_SLOW, withSearchTime } from "./search-hits";
import { SEARCH_BUSY } from "./search-turns";

describe("Project search (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;
  let projectId: string;

  const authed = (req: request.Test) =>
    req.set("Cookie", authCookie).set("x-csrf-token", csrfToken);

  const search = (query: string) =>
    authed(
      request(app.getHttpServer()).get(
        `/v1/projects/${projectSlug}/search?${query}`,
      ),
    );

  /** Names of the results, in order. */
  const names = (body: { results: { name: string }[] }) =>
    body.results.map((r) => r.name);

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

    const project = await authed(
      request(app.getHttpServer()).post("/v1/projects"),
    ).send({ name: "Drowned Coast" });
    projectSlug = project.body.slug;
    projectId = project.body.id;

    const spells = await authed(
      request(app.getHttpServer()).post(
        `/v1/projects/${projectSlug}/entity-types`,
      ),
    )
      .send({ name: "Spells", icon: "sparkles", color: "#7c3aed" })
      .expect(201);

    const entity = (
      type: "CHARACTER" | "LOCATION" | "ITEM",
      name: string,
      slug: string,
      extra: object = {},
    ) =>
      prisma.entity.create({
        data: { projectId, type, name, slug, ...extra },
      });
    await entity("CHARACTER", "Sera Mournwood", "sera-mournwood", {
      summary: "A tidewalker who maps the drowned coast.",
    });
    await entity("LOCATION", "The Drowned Coast", "the-drowned-coast");
    await entity("ITEM", "Tide Lantern", "tide-lantern", {
      item: { create: {} },
    });
    await entity("ITEM", "Tide Ward", "tide-ward", {
      item: { create: { itemTypeId: spells.body.id } },
    });
    await prisma.loreArticle.create({
      data: {
        projectId,
        title: "Tide Songs",
        slug: "tide-songs",
        content: "Songs of the tide.",
      },
    });
    await prisma.timelineEvent.create({
      data: {
        projectId,
        name: "Tidewalker exodus",
        date: "112",
        sortOrder: 1,
      },
    });
  });

  it("returns only entities of the requested built-in type", async () => {
    const res = await search("q=e&types=entity&entityType=LOCATION").expect(
      200,
    );

    expect(names(res.body)).toEqual(["The Drowned Coast"]);
  });

  it("returns only items of a custom type, with that type's name, icon, and color", async () => {
    const res = await search("q=tide&types=entity&itemType=spells").expect(200);

    expect(res.body.results).toEqual([
      {
        kind: "entity",
        id: expect.any(String),
        slug: "tide-ward",
        name: "Tide Ward",
        detail: "ITEM",
        itemType: {
          slug: "spells",
          name: "Spells",
          icon: "sparkles",
          color: "#7c3aed",
        },
        excerpt: null,
        marks: { name: [[0, 4]] },
      },
    ]);
  });

  it('returns only items without a custom type for itemType "none"', async () => {
    const res = await search("q=tide&types=entity&itemType=none").expect(200);

    expect(names(res.body)).toEqual(["Tide Lantern"]);
    expect(res.body.results[0].itemType).toBeNull();
  });

  it("leaves other kinds unfiltered when an entity filter is given", async () => {
    const res = await search(
      "q=tide&types=entity,lore,timeline&entityType=CHARACTER",
    ).expect(200);

    // Sera matches by her summary, so she follows the name matches.
    expect(names(res.body)).toEqual([
      "Tide Songs",
      "Tidewalker exodus",
      "Sera Mournwood",
    ]);
  });

  it("lists records by name when the query is empty", async () => {
    const res = await search("types=entity&entityType=ITEM").expect(200);

    expect(names(res.body)).toEqual(["Tide Lantern", "Tide Ward"]);
  });

  it("rejects an unknown entity type", async () => {
    const res = await search("q=tide&entityType=SPELL").expect(400);

    expect(res.body.message).toEqual([
      "entityType must be one of the following values: CHARACTER, LOCATION, ORGANIZATION, ITEM",
    ]);
  });

  it("rejects an item type filter combined with a different entity type", async () => {
    const res = await search(
      "q=tide&entityType=CHARACTER&itemType=spells",
    ).expect(400);

    expect(res.body.message).toBe(
      "itemType only applies to items, so entityType must be ITEM or left out",
    );
  });

  it("rejects an entity filter when the requested kinds leave out entities", async () => {
    const res = await search("q=tide&types=lore&entityType=CHARACTER").expect(
      400,
    );

    expect(res.body.message).toBe(
      "entityType and itemType filter entities, so types must include entity",
    );
  });

  it("rejects a limit below one", async () => {
    await search("q=tide&limit=0").expect(400);
  });

  /** The parts of a result's excerpt that are marked. */
  const marked = (hit: {
    excerpt: string;
    marks: { excerpt: [number, number][] };
  }) => hit.marks.excerpt.map(([start, end]) => hit.excerpt.slice(start, end));

  const character = (name: string, extra: object = {}) =>
    prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name,
        slug: `c-${Buffer.from(name).toString("hex").slice(0, 60)}`,
        ...extra,
      },
    });

  it("lists the exact name, names that begin with the query, names that contain it, names with a typing mistake, then texts", async () => {
    await character("Ilsa Vane");
    await character("Ilsa");
    await character("Old Ilsa");
    await character("Milsander");
    await character("Tomas", { summary: "A friend of Ilsa." });

    const exact = await search("q=ilsa").expect(200);
    const mistyped = await search("q=ilas&types=entity").expect(200);

    expect(names(exact.body)).toEqual([
      "Ilsa",
      "Ilsa Vane",
      "Old Ilsa",
      "Milsander",
      "Tomas",
    ]);
    expect(names(mistyped.body)).toEqual(["Ilsa", "Old Ilsa", "Ilsa Vane"]);
  });

  it("finds a record by a word being typed, in any case and without its accents", async () => {
    await character("Éowyn", { summary: "She rides to the Gate of Dawn." });

    for (const query of ["eow", "ÉOWYN", "gat daw"]) {
      const res = await search(`q=${encodeURIComponent(query)}`).expect(200);
      expect(names(res.body), query).toEqual(["Éowyn"]);
    }
  });

  it.each([
    ["Russian", "Василиса", "Она хранит серебряный ключ.", "серебр"],
    ["Greek", "Ελένη", "Φυλάει το ασημένιο κλειδί.", "ΑΣΗΜΕΝΙΟ"],
    ["Japanese", "千尋", "彼女は銀の鍵を持っている。", "銀の鍵"],
    ["Korean", "지은", "그녀는 은열쇠를 지킨다.", "은열쇠"],
    ["Arabic", "ليلى", "هي تحرس المفتاح الفضي.", "المفتاح"],
    ["Hindi", "मीरा", "वह चांदी की चाबी रखती है।", "चांदी"],
    ["Thai", "มาลี", "เธอเก็บกุญแจเงินไว้", "กุญแจ"],
    ["Turkish", "Işıl", "Gümüş anahtarı saklıyor.", "gumus"],
  ])("finds a name and a word of a text in %s", async (_, name, text, word) => {
    await character(name, { summary: text });

    const byName = await search(`q=${encodeURIComponent(name)}`).expect(200);
    const byWord = await search(`q=${encodeURIComponent(word)}`).expect(200);

    expect(names(byName.body)).toEqual([name]);
    expect(names(byWord.body)).toEqual([name]);
    expect(marked(byWord.body.results[0])).toHaveLength(1);
  });

  it("finds a record whose names and texts together have every word, and no other", async () => {
    await character("Ilsa Vane", {
      summary: "A smuggler.",
      backstory: "She stole the lantern.",
    });
    await character("Ilsa Storm", { summary: "A smuggler." });

    const res = await search("q=ilsa lantern smuggler").expect(200);

    expect(names(res.body)).toEqual(["Ilsa Vane"]);
    expect(res.body.total).toBe(1);
  });

  it("shows the words around a match and marks it", async () => {
    await character("Tomas", {
      backstory: `${"He waited. ".repeat(900)}Then he found the obsidian mirror. ${"He waited. ".repeat(900)}`,
    });

    const res = await search("q=obsid").expect(200);

    expect(res.body.results[0].excerpt).toContain("found the obsidian mirror");
    expect(marked(res.body.results[0])).toEqual(["obsid"]);
  });

  it("counts matches of every kind while a kind is chosen, and pages through them", async () => {
    const first = await search("q=tide&types=entity&limit=1").expect(200);
    const second = await search("q=tide&types=entity&limit=1&offset=1").expect(
      200,
    );

    expect(names(first.body)).toEqual(["Tide Ward"]);
    expect(names(second.body)).toEqual(["Tide Lantern"]);
    expect(first.body).toMatchObject({
      total: 3,
      counts: { character: 1, item: 2, lore: 1, timeline: 1 },
    });
  });

  it("finds custom field values, and none that the record's page leaves out", async () => {
    await prisma.entityFieldSchema.create({
      data: {
        projectId,
        entityType: "CHARACTER",
        kinds: ["Droid"],
        fieldSchema: [
          { key: "oath", label: "Oath", type: "text" },
          { key: "model", label: "Model", type: "text", kind: "Droid" },
        ],
      },
    });
    await character("Tomas", {
      character: {
        create: { customFields: { oath: "Never kneel", model: "Kneeler" } },
      },
    });

    const oath = await search("q=never kneel").expect(200);
    const otherKind = await search("q=kneeler").expect(200);

    expect(names(oath.body)).toEqual(["Tomas"]);
    expect(oath.body.results[0].excerpt).toBe("Never kneel");
    expect(names(otherKind.body)).toEqual([]);
  });

  describe("after a change", () => {
    const call = (
      method: "post" | "patch" | "delete",
      path: string,
      body?: object,
    ) =>
      authed(
        request(app.getHttpServer())[method](
          `/v1/projects/${projectSlug}${path}`,
        ),
      ).send(body);
    const found = async (query: string) =>
      names((await search(`q=${query}`).expect(200)).body);
    /** Undoes the latest change to a record of the model. */
    const undoLatest = async (targetModel: string) => {
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { projectId, targetModel },
        orderBy: { sequence: "desc" },
      });
      await call("post", `/history/${entry.id}/undo`).expect(200);
    };

    it("finds a renamed record by its new name, and texts that link to it by the new link", async () => {
      await call("post", "/entities", { type: "CHARACTER", name: "Kael" });
      await call("post", "/lore", {
        title: "Harbor",
        content: "Ask [[Kael]].",
      }).expect(201);

      await call("patch", "/entities/kael", { name: "Brannoc" }).expect(200);
      await prisma.entityName.deleteMany({});

      expect(await found("brannoc")).toEqual(["Brannoc", "Harbor"]);
      expect(await found("kael")).toEqual([]);

      await undoLatest("Entity");

      expect(await found("kael")).toEqual(["Kael", "Harbor"]);
      expect(await found("brannoc")).toEqual([]);
    });

    it("stops finding a deleted record, and finds it again when the delete is undone", async () => {
      await call("delete", "/lore/tide-songs").expect((res) =>
        expect(res.status).toBeLessThan(300),
      );

      expect(await found("songs")).toEqual([]);

      await undoLatest("LoreArticle");

      expect(await found("songs")).toEqual(["Tide Songs"]);
    });
  });

  it("leaves most database connections to other requests while many searches run", async () => {
    // Every search waits for this lock, as slow ones would for their rows.
    const held = await heldTransaction(
      prisma,
      (tx) =>
        tx.$executeRaw`LOCK TABLE "search_entries" IN ACCESS EXCLUSIVE MODE`,
    );
    const searches = Array.from({ length: 15 }, () =>
      search("q=tide").then((res) => res.status),
    );
    await sessionsWait(prisma, 1);
    await sleep(300);
    const { total, idle, waiting } = prisma.connectionPoolStats();
    await held.commit();
    await Promise.all(searches);

    // One connection holds the lock.
    expect({ searching: total - idle - 1 <= 3, waiting }).toEqual({
      searching: true,
      waiting: 0,
    });
  });

  it("answers the search a person ends up with after many they typed past", async () => {
    // Every search waits for this lock, as slow ones would for their rows.
    const held = await heldTransaction(
      prisma,
      (tx) =>
        tx.$executeRaw`LOCK TABLE "search_entries" IN ACCESS EXCLUSIVE MODE`,
    );
    const server = app.getHttpServer() as Server;
    let closed = 0;
    const countClosed = (_req: unknown, res: ServerResponse) =>
      void res.on("close", () => (closed += 1));
    server.on("request", countClosed);
    const { port } = server.address() as AddressInfo;
    const typing = new AbortController();
    const left = Array.from({ length: 8 }, () =>
      fetch(
        `http://127.0.0.1:${port}/v1/projects/${projectSlug}/search?q=tid`,
        { headers: { cookie: authCookie }, signal: typing.signal },
      ).catch(() => null),
    );
    await sessionsWait(prisma, 2);
    // Until the others wait for a turn.
    await sleep(300);
    typing.abort();
    await Promise.all(left);
    await vi.waitFor(() => expect(closed).toBe(left.length));
    server.off("request", countClosed);

    const last = search("q=tide&types=lore").then((res) => res);
    await sleep(300);
    await held.commit();

    const { status, body } = await last;
    expect(status).toBe(200);
    expect(names(body)).toEqual(["Tide Songs"]);
  });

  describe("the time one search may read", () => {
    it("ends a search at three seconds, however many statements it is spread over", async () => {
      let finished = 0;
      const search = withSearchTime(prisma, async (tx) => {
        for (let second = 0; second < 5; second += 1) {
          await tx.$executeRaw`SELECT pg_sleep(1)`;
          finished += 1;
        }
      });

      await expect(search).rejects.toMatchObject({
        status: 503,
        message: SEARCH_TOO_SLOW,
      });
      expect(finished).toBe(2);
    });

    it("says that search is busy when no database connection becomes free", async () => {
      const held = await Promise.all(
        Array.from({ length: prisma.connectionPoolSize }, () =>
          heldTransaction(prisma, (tx) => tx.$executeRaw`SELECT 1`),
        ),
      );

      const search = withSearchTime(prisma, () => Promise.resolve());

      await expect(search).rejects.toMatchObject({
        status: 503,
        message: SEARCH_BUSY,
      });
      await Promise.all(held.map(({ commit }) => commit()));
    });
  });

  it("answers a query of punctuation, operators, or a very long word without results or an error", async () => {
    for (const query of ["' | !*", "&&&", "%", "_", "\\", "a".repeat(200)]) {
      const res = await search(`q=${encodeURIComponent(query)}`).expect(200);
      expect(res.body.results, query).toEqual([]);
    }
    await search(`q=${"a".repeat(201)}`).expect(400);
  });
});
