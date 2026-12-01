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

const SECRET = "Ilsa is the lost heir";
const VOICE = "Clipped, never says please";

describe("Public wiki (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let ownerId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const owner = await createAuthenticatedUser(prisma, module);
    ownerId = owner.user.id;
  });

  const get = (path: string) => request(app.getHttpServer()).get(`/v1${path}`);

  /** A small world with one of everything the wiki shows. */
  async function seedWorld(visibility: "PUBLIC" | "UNLISTED" | "PRIVATE") {
    const project = await prisma.project.create({
      data: {
        name: "Ashen Reach",
        slug: "ashen-reach",
        description: "Drowned kingdoms",
        visibility,
        ownerId,
      },
    });
    const p = project.id;

    await prisma.entityFieldSchema.create({
      data: {
        projectId: p,
        entityType: "CHARACTER",
        fieldSchema: [{ key: "rank", label: "Rank", type: "text" }],
      },
    });

    const ilsa = await prisma.entity.create({
      data: {
        projectId: p,
        type: "CHARACTER",
        name: "Ilsa Vane",
        slug: "ilsa-vane",
        summary: "A cartographer.",
        description: "Charts the **drowned coast**.",
        secrets: SECRET,
        character: {
          create: {
            role: "Protagonist",
            voiceNotes: VOICE,
            customFields: { rank: "Journeyman" },
          },
        },
      },
    });
    const guild = await prisma.entity.create({
      data: {
        projectId: p,
        type: "ORGANIZATION",
        name: "Cartographers' Guild",
        slug: "cartographers-guild",
        secrets: SECRET,
        organization: { create: { ideology: "Knowledge in trust" } },
      },
    });
    await prisma.orgMember.create({
      data: {
        characterId: ilsa.id,
        organizationId: guild.id,
        role: "Apprentice",
      },
    });
    const saltmere = await prisma.entity.create({
      data: {
        projectId: p,
        type: "LOCATION",
        name: "Saltmere",
        slug: "saltmere",
        location: { create: { region: "Shoals" } },
      },
    });

    const ships = await prisma.itemType.create({
      data: { projectId: p, name: "Ships", slug: "ships", fieldSchema: [] },
    });
    await prisma.entity.create({
      data: {
        projectId: p,
        type: "ITEM",
        name: "The Lantern",
        slug: "the-lantern",
        item: { create: { itemTypeId: ships.id } },
      },
    });
    await prisma.entity.create({
      data: {
        projectId: p,
        type: "ITEM",
        name: "Torn Page",
        slug: "torn-page",
        item: { create: {} },
      },
    });

    await prisma.relationship.create({
      data: {
        projectId: p,
        sourceEntityId: ilsa.id,
        targetEntityId: guild.id,
        label: "member of",
      },
    });

    const lore = await prisma.loreArticle.create({
      data: {
        projectId: p,
        title: "The Flood of Glass",
        slug: "the-flood-of-glass",
        category: "History",
        content: "## The rising\n\nThe western sea rose and **did not fall**.",
      },
    });
    await prisma.loreArticleEntity.create({
      data: { loreArticleId: lore.id, entityId: ilsa.id },
    });

    const event = await prisma.timelineEvent.create({
      data: {
        projectId: p,
        name: "Ilsa charts the coast",
        date: "Year 1182 AR",
        sortOrder: 1,
        description: "The survey begins.",
      },
    });
    await prisma.timelineEventEntity.create({
      data: { timelineEventId: event.id, entityId: ilsa.id },
    });

    const plotline = await prisma.plotline.create({
      data: {
        projectId: p,
        name: "The Unmapped Sea",
        slug: "the-unmapped-sea",
        description: "Ilsa follows the last survey.",
        plotPoints: {
          create: [
            {
              sequenceNumber: 1,
              title: "The sealed atlas",
              entities: { create: [{ entityId: ilsa.id }] },
            },
          ],
        },
      },
    });

    await prisma.work.create({
      data: {
        projectId: p,
        title: "The Cartographer's Daughter",
        slug: "the-cartographers-daughter",
        chronologicalOrder: 1,
        releaseOrder: 1,
        synopsis: "Book one.",
        chapters: {
          create: [
            {
              title: "Lanterns over Saltmere",
              sequenceNumber: 1,
              notes: "Private chapter notes",
              scenes: {
                create: [
                  {
                    title: "A price in salt",
                    sequenceNumber: 1,
                    content: "Private manuscript prose",
                    styleNotes: "Private style notes",
                    plotlineId: plotline.id,
                    locationId: saltmere.id,
                    characters: {
                      create: [{ entityId: ilsa.id, isPov: true }],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    });

    return project;
  }

  describe("private worlds", () => {
    it("returns 404 from every public endpoint", async () => {
      await seedWorld("PRIVATE");
      for (const path of [
        "/worlds/ashen-reach",
        "/worlds/ashen-reach/search-index",
        "/worlds/ashen-reach/entities",
        "/worlds/ashen-reach/entities/ilsa-vane",
        "/worlds/ashen-reach/lore",
        "/worlds/ashen-reach/lore/the-flood-of-glass",
        "/worlds/ashen-reach/timeline",
        "/worlds/ashen-reach/relationships",
        "/worlds/ashen-reach/storyboard",
      ]) {
        await get(path).expect(404);
      }
    });
  });

  describe("private fields", () => {
    it("never returns secrets, voice notes, scene prose, style notes, or chapter notes", async () => {
      await seedWorld("PUBLIC");
      const bodies = await Promise.all(
        [
          "/worlds/ashen-reach",
          "/worlds/ashen-reach/search-index",
          "/worlds/ashen-reach/entities",
          "/worlds/ashen-reach/entities/ilsa-vane",
          "/worlds/ashen-reach/entities/cartographers-guild",
          "/worlds/ashen-reach/lore",
          "/worlds/ashen-reach/lore/the-flood-of-glass",
          "/worlds/ashen-reach/timeline",
          "/worlds/ashen-reach/relationships",
          "/worlds/ashen-reach/storyboard",
        ].map(async (path) =>
          JSON.stringify((await get(path).expect(200)).body),
        ),
      );
      for (const body of bodies) {
        expect(body).not.toContain(SECRET);
        expect(body).not.toContain(VOICE);
        expect(body).not.toContain("Private manuscript prose");
        expect(body).not.toContain("Private style notes");
        expect(body).not.toContain("Private chapter notes");
        expect(body).not.toMatch(/"(secrets|voiceNotes|styleNotes|ownerId)"/);
      }
    });
  });

  describe("GET /worlds/:slug", () => {
    it("lists entity types with counts, including custom and untyped items", async () => {
      await seedWorld("UNLISTED");
      const res = await get("/worlds/ashen-reach").expect(200);

      expect(res.body).toMatchObject({
        name: "Ashen Reach",
        slug: "ashen-reach",
        description: "Drowned kingdoms",
        visibility: "UNLISTED",
        counts: {
          lore: 1,
          events: 1,
          eras: 0,
          relationships: 1,
          plotlines: 1,
          works: 1,
        },
      });
      expect(res.body.types).toEqual([
        {
          type: "CHARACTER",
          label: "Characters",
          itemTypeSlug: null,
          color: null,
          count: 1,
        },
        {
          type: "LOCATION",
          label: "Locations",
          itemTypeSlug: null,
          color: null,
          count: 1,
        },
        {
          type: "ORGANIZATION",
          label: "Organizations",
          itemTypeSlug: null,
          color: null,
          count: 1,
        },
        {
          type: "ITEM",
          label: "Ships",
          itemTypeSlug: "ships",
          color: null,
          count: 1,
        },
        {
          type: "ITEM",
          label: "Items",
          itemTypeSlug: "none",
          color: null,
          count: 1,
        },
      ]);
    });
  });

  describe("GET /worlds/:slug/search-index", () => {
    it("indexes every readable kind with an excerpt instead of a body", async () => {
      await seedWorld("PUBLIC");
      const res = await get("/worlds/ashen-reach/search-index").expect(200);

      const byTitle = (title: string) =>
        res.body.find((entry: { title: string }) => entry.title === title);

      expect(byTitle("Ilsa Vane")).toEqual({
        kind: "entity",
        id: expect.any(String),
        slug: "ilsa-vane",
        title: "Ilsa Vane",
        entityType: "CHARACTER",
        label: null,
        summary: "A cartographer.",
        imageUrl: null,
      });
      expect(byTitle("The Lantern")).toMatchObject({ label: "Ships" });
      expect(byTitle("The Flood of Glass")).toEqual({
        kind: "lore",
        id: expect.any(String),
        slug: "the-flood-of-glass",
        title: "The Flood of Glass",
        label: "History",
        summary: "The rising The western sea rose and did not fall.",
      });
      expect(byTitle("Ilsa charts the coast")).toEqual({
        kind: "event",
        id: expect.any(String),
        title: "Ilsa charts the coast",
        label: "Year 1182 AR",
        summary: "The survey begins.",
      });
      expect(byTitle("The Unmapped Sea")).toMatchObject({
        kind: "plotline",
        slug: "the-unmapped-sea",
      });
      expect(byTitle("The Cartographer's Daughter")).toMatchObject({
        kind: "work",
        slug: "the-cartographers-daughter",
      });
      // 5 entities, 1 lore article, 1 event, 1 plotline, 1 work.
      expect(res.body).toHaveLength(9);
    });
  });

  describe("GET /worlds/:slug/entities", () => {
    it("filters items by custom type, or by having none", async () => {
      await seedWorld("PUBLIC");
      const ships = await get(
        "/worlds/ashen-reach/entities?type=ITEM&itemType=ships",
      ).expect(200);
      const untyped = await get(
        "/worlds/ashen-reach/entities?type=ITEM&itemType=none",
      ).expect(200);

      expect(ships.body.map((e: { name: string }) => e.name)).toEqual([
        "The Lantern",
      ]);
      expect(untyped.body.map((e: { name: string }) => e.name)).toEqual([
        "Torn Page",
      ]);
    });
  });

  describe("GET /worlds/:slug/entities/:entitySlug", () => {
    it("serves item fields stored as a JSON string as an empty object, never as text", async () => {
      await seedWorld("PUBLIC");
      const lantern = await prisma.entity.findFirstOrThrow({
        where: { slug: "the-lantern" },
      });
      await prisma.item.update({
        where: { entityId: lantern.id },
        data: { fields: JSON.stringify({ ship_class: "freighter" }) },
      });

      const res = await get("/worlds/ashen-reach/entities/the-lantern").expect(
        200,
      );

      expect(res.body.item.fields).toEqual({});
    });

    it("returns the article with its custom fields and linked context", async () => {
      await seedWorld("PUBLIC");
      const res = await get("/worlds/ashen-reach/entities/ilsa-vane").expect(
        200,
      );

      expect(res.body.fieldSchema).toEqual([
        { key: "rank", label: "Rank", type: "text" },
      ]);
      expect(res.body.character).toMatchObject({
        role: "Protagonist",
        customFields: { rank: "Journeyman" },
        orgMemberships: [
          {
            role: "Apprentice",
            organization: {
              entity: expect.objectContaining({ slug: "cartographers-guild" }),
            },
          },
        ],
      });
      expect(
        res.body.sourceRelationships.map(
          (r: { label: string; targetEntity: { slug: string } }) =>
            `${r.label}:${r.targetEntity.slug}`,
        ),
      ).toEqual(["member of:cartographers-guild"]);
      expect(res.body.loreArticleEntities[0].loreArticle.slug).toBe(
        "the-flood-of-glass",
      );
      expect(res.body.timelineEventEntities[0].timelineEvent.name).toBe(
        "Ilsa charts the coast",
      );
      expect(res.body.sceneCharacters).toEqual([
        {
          isPov: true,
          role: null,
          scene: {
            id: expect.any(String),
            title: "A price in salt",
            sequenceNumber: 1,
            chapter: {
              title: "Lanterns over Saltmere",
              sequenceNumber: 1,
              work: {
                title: "The Cartographer's Daughter",
                slug: "the-cartographers-daughter",
              },
            },
          },
        },
      ]);
      expect(
        res.body.plotPointEntities.map(
          (link: {
            plotPoint: { title: string; plotline: { slug: string } };
          }) => `${link.plotPoint.plotline.slug}:${link.plotPoint.title}`,
        ),
      ).toEqual(["the-unmapped-sea:The sealed atlas"]);
    });

    it("returns 404 for an entity that doesn't exist", async () => {
      await seedWorld("PUBLIC");
      await get("/worlds/ashen-reach/entities/nobody").expect(404);
    });
  });
});
