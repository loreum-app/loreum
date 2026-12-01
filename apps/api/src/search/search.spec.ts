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

describe("Project search (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let authCookie: string;
  let csrfToken: string;
  let projectSlug: string;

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
    const projectId: string = project.body.id;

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
});
