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
    await prisma.relationship.create({
      data: {
        projectId: p,
        sourceEntityId: ilsa.id,
        targetEntityId: guild.id,
        kind: "membership",
        label: "Apprentice",
        targetLabel: "Has member",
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

    const history = await prisma.loreCategory.create({
      data: { projectId: p, name: "History", sortOrder: 0 },
    });
    const lore = await prisma.loreArticle.create({
      data: {
        projectId: p,
        title: "The Flood of Glass",
        slug: "the-flood-of-glass",
        categoryId: history.id,
        content: "## The rising\n\nThe western sea rose and **did not fall**.",
      },
    });
    await prisma.loreArticleEntity.create({
      data: { projectId: p, loreArticleId: lore.id, entityId: ilsa.id },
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
      data: { projectId: p, timelineEventId: event.id, entityId: ilsa.id },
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
        "/worlds/ashen-reach/lore-categories",
        "/worlds/ashen-reach/timeline",
        "/worlds/ashen-reach/relationships",
        "/worlds/ashen-reach/storyboard",
        "/worlds/ashen-reach/plotlines/the-unmapped-sea",
        "/worlds/ashen-reach/works/the-cartographers-daughter",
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
          "/worlds/ashen-reach/lore-categories",
          "/worlds/ashen-reach/timeline",
          "/worlds/ashen-reach/relationships",
          "/worlds/ashen-reach/storyboard",
          "/worlds/ashen-reach/plotlines/the-unmapped-sea",
          "/worlds/ashen-reach/works/the-cartographers-daughter",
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

  describe("GET /worlds/:slug/plotlines/:plotlineSlug", () => {
    it("returns the plotline with its plot points in sequence and their links", async () => {
      const project = await seedWorld("PUBLIC");
      const plotline = await prisma.plotline.findFirstOrThrow({
        where: { slug: "the-unmapped-sea" },
      });
      const saltmere = await prisma.entity.findFirstOrThrow({
        where: { slug: "saltmere" },
      });
      const scene = await prisma.scene.findFirstOrThrow({
        where: { title: "A price in salt" },
      });
      const event = await prisma.timelineEvent.findFirstOrThrow({
        where: { name: "Ilsa charts the coast" },
      });
      // Created out of order, so the response must sort by sequence.
      await prisma.plotPoint.create({
        data: {
          projectId: plotline.projectId,
          plotlineId: plotline.id,
          sequenceNumber: 3,
          title: "The drowned towers",
        },
      });
      await prisma.plotPoint.create({
        data: {
          projectId: plotline.projectId,
          plotlineId: plotline.id,
          sequenceNumber: 2,
          title: "Passage to Saltmere",
          label: "rising action",
          description: "Nyra names her price.",
          locationId: saltmere.id,
          sceneId: scene.id,
          timelineEventId: event.id,
        },
      });
      await prisma.plotline.create({
        data: {
          projectId: project.id,
          name: "The Lantern Riots",
          slug: "the-lantern-riots",
          parentPlotlineId: plotline.id,
        },
      });

      const res = await get(
        "/worlds/ashen-reach/plotlines/the-unmapped-sea",
      ).expect(200);

      expect(res.body).toMatchObject({
        name: "The Unmapped Sea",
        slug: "the-unmapped-sea",
        description: "Ilsa follows the last survey.",
        thematicStatement: null,
        parentPlotline: null,
        childPlotlines: [
          { name: "The Lantern Riots", slug: "the-lantern-riots" },
        ],
      });
      expect(
        res.body.plotPoints.map((p: { title: string }) => p.title),
      ).toEqual([
        "The sealed atlas",
        "Passage to Saltmere",
        "The drowned towers",
      ]);
      expect(res.body.plotPoints[0].entities).toEqual([
        { entity: expect.objectContaining({ slug: "ilsa-vane" }) },
      ]);
      expect(res.body.plotPoints[1]).toMatchObject({
        sequenceNumber: 2,
        label: "rising action",
        description: "Nyra names her price.",
        location: expect.objectContaining({ slug: "saltmere" }),
        scene: {
          id: scene.id,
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
        timelineEvent: {
          id: event.id,
          name: "Ilsa charts the coast",
          date: "Year 1182 AR",
        },
      });
    });

    it("returns 404 for a plotline the world doesn't have", async () => {
      await seedWorld("PUBLIC");
      await get("/worlds/ashen-reach/plotlines/no-such-arc").expect(404);
    });
  });

  describe("GET /worlds/:slug/works/:workSlug", () => {
    it("returns the work with chapters and scenes in sequence, without prose or notes", async () => {
      await seedWorld("PUBLIC");
      const work = await prisma.work.findFirstOrThrow({
        where: { slug: "the-cartographers-daughter" },
      });
      // Chapter 2 first and its scenes out of order, so sorting is tested.
      await prisma.chapter.create({
        data: {
          projectId: work.projectId,
          workId: work.id,
          title: "The drowned towers",
          sequenceNumber: 2,
          scenes: {
            create: [
              { sequenceNumber: 2, title: "Lit from within" },
              {
                sequenceNumber: 1,
                description: "The survey reaches the coast.",
              },
            ],
          },
        },
      });

      const res = await get(
        "/worlds/ashen-reach/works/the-cartographers-daughter",
      ).expect(200);

      expect(res.body).toMatchObject({
        title: "The Cartographer's Daughter",
        slug: "the-cartographers-daughter",
        synopsis: "Book one.",
        status: "concept",
        chronologicalOrder: 1,
        releaseOrder: 1,
      });
      expect(
        res.body.chapters.map(
          (c: {
            title: string;
            scenes: { title: string | null; sequenceNumber: number }[];
          }) => [
            c.title,
            c.scenes.map((s) => s.title ?? `#${s.sequenceNumber}`),
          ],
        ),
      ).toEqual([
        ["Lanterns over Saltmere", ["A price in salt"]],
        ["The drowned towers", ["#1", "Lit from within"]],
      ]);
      expect(res.body.chapters[0].scenes[0]).toMatchObject({
        title: "A price in salt",
        description: null,
        location: expect.objectContaining({ slug: "saltmere" }),
        timelineEvent: null,
        plotline: { name: "The Unmapped Sea", slug: "the-unmapped-sea" },
        characters: [
          {
            isPov: true,
            role: null,
            entity: expect.objectContaining({ slug: "ilsa-vane" }),
          },
        ],
      });
      expect(res.body.chapters[0]).not.toHaveProperty("notes");
      expect(res.body.chapters[0].scenes[0]).not.toHaveProperty("content");
      expect(res.body.chapters[0].scenes[0]).not.toHaveProperty("styleNotes");
    });

    it("keeps manuscript prose private by default, even when the world is public", async () => {
      await seedWorld("PUBLIC");
      const res = await get(
        "/worlds/ashen-reach/works/the-cartographers-daughter",
      ).expect(200);
      expect(res.body.publishManuscript).toBe(false);
      expect(JSON.stringify(res.body)).not.toContain(
        "Private manuscript prose",
      );
      expect(res.body.chapters[0].scenes[0]).not.toHaveProperty("wordCount");
    });

    it("serves the prose and word count of a work that publishes its manuscript, still without style notes", async () => {
      await seedWorld("PUBLIC");
      await prisma.work.update({
        where: {
          projectId_slug: {
            projectId: (
              await prisma.project.findFirstOrThrow({
                where: { slug: "ashen-reach" },
              })
            ).id,
            slug: "the-cartographers-daughter",
          },
        },
        data: { publishManuscript: true },
      });
      await prisma.scene.updateMany({
        where: { title: "A price in salt" },
        data: { wordCount: 3 },
      });

      const res = await get(
        "/worlds/ashen-reach/works/the-cartographers-daughter",
      ).expect(200);
      expect(res.body.publishManuscript).toBe(true);
      expect(res.body.chapters[0].scenes[0]).toMatchObject({
        title: "A price in salt",
        content: "Private manuscript prose",
        wordCount: 3,
      });
      expect(res.body.chapters[0].scenes[0]).not.toHaveProperty("styleNotes");
      expect(res.body.chapters[0]).not.toHaveProperty("notes");
    });

    it("returns 404 for a work the world doesn't have", async () => {
      await seedWorld("PUBLIC");
      await get("/worlds/ashen-reach/works/no-such-book").expect(404);
    });
  });

  describe("GET /worlds/:slug/timeline", () => {
    it("lists events by date, with undated events last", async () => {
      const project = await seedWorld("PUBLIC");
      await prisma.project.update({
        where: { id: project.id },
        data: { timelineMode: "custom" },
      });
      await prisma.timelineEvent.createMany({
        data: [
          { name: "The flood", date: "Year 900", dateValue: 900, sortOrder: 2 },
          { name: "The founding", date: "Year 4", dateValue: 4, sortOrder: 3 },
        ].map((event) => ({ ...event, projectId: project.id })),
      });

      const res = await get("/worlds/ashen-reach/timeline").expect(200);

      expect(res.body.map((e: { name: string }) => e.name)).toEqual([
        "The founding",
        "The flood",
        "Ilsa charts the coast",
      ]);
    });
  });

  describe("GET /worlds/:slug", () => {
    it("reports the world's theme so the wiki renders in it", async () => {
      const project = await seedWorld("PUBLIC");
      await prisma.project.update({
        where: { id: project.id },
        data: { theme: "console" },
      });
      const res = await get("/worlds/ashen-reach").expect(200);
      expect(res.body.theme).toBe("console");
    });

    it("reports the world's calendar so the wiki can label dates before zero", async () => {
      const project = await seedWorld("PUBLIC");
      await prisma.project.update({
        where: { id: project.id },
        data: {
          timelineMode: "custom",
          timelineLabelSuffix: " ABY",
          timelineBeforeZeroSuffix: " BBY",
        },
      });
      const res = await get("/worlds/ashen-reach").expect(200);
      expect(res.body.calendar).toEqual({
        mode: "custom",
        prefix: null,
        suffix: " ABY",
        beforeZeroPrefix: null,
        beforeZeroSuffix: " BBY",
        zeroSide: "after",
        timelineCalendar: null,
        start: null,
        end: null,
      });
    });

    it("reports which side of zero the world labels year 0 on", async () => {
      const project = await seedWorld("PUBLIC");
      await prisma.project.update({
        where: { id: project.id },
        data: {
          timelineMode: "custom",
          timelineLabelSuffix: " ABY",
          timelineBeforeZeroSuffix: " BBY",
          timelineZeroSide: "before",
        },
      });
      const res = await get("/worlds/ashen-reach").expect(200);
      expect(res.body.calendar).toEqual({
        mode: "custom",
        prefix: null,
        suffix: " ABY",
        beforeZeroPrefix: null,
        beforeZeroSuffix: " BBY",
        zeroSide: "before",
        timelineCalendar: null,
        start: null,
        end: null,
      });
    });

    it("reports the world's timeline range so the wiki can chart relationships across it", async () => {
      const project = await seedWorld("PUBLIC");
      await prisma.project.update({
        where: { id: project.id },
        data: {
          timelineMode: "custom",
          timelineStart: -32,
          timelineEnd: 35,
          timelineLabelSuffix: " ABY",
          timelineBeforeZeroSuffix: " BBY",
        },
      });
      const res = await get("/worlds/ashen-reach").expect(200);
      expect(res.body.calendar).toEqual({
        mode: "custom",
        prefix: null,
        suffix: " ABY",
        beforeZeroPrefix: null,
        beforeZeroSuffix: " BBY",
        zeroSide: "after",
        timelineCalendar: null,
        start: -32,
        end: 35,
      });
    });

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
          // Ilsa's membership in the guild and her general relationship to it.
          relationships: 2,
          plotlines: 1,
          works: 1,
          maps: 0,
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

  describe("work formats", () => {
    it("gives a work's format wherever the wiki names its parts", async () => {
      await seedWorld("PUBLIC");
      await prisma.work.updateMany({ data: { format: "FILM" } });
      const scene = await prisma.scene.findFirstOrThrow();
      await prisma.plotPoint.updateMany({ data: { sceneId: scene.id } });
      const world = "/worlds/ashen-reach";

      const work = await get(
        `${world}/works/the-cartographers-daughter`,
      ).expect(200);
      expect(work.body.format).toBe("FILM");
      const storyboard = await get(`${world}/storyboard`).expect(200);
      expect(storyboard.body.works).toMatchObject([{ format: "FILM" }]);
      const plotline = await get(`${world}/plotlines/the-unmapped-sea`).expect(
        200,
      );
      expect(plotline.body.plotPoints[0].scene.chapter.work.format).toBe(
        "FILM",
      );
      const entity = await get(`${world}/entities/ilsa-vane`).expect(200);
      expect(entity.body.sceneCharacters[0].scene.chapter.work.format).toBe(
        "FILM",
      );
      const index = await get(`${world}/search-index`).expect(200);
      expect(
        index.body.find((e: { kind: string }) => e.kind === "scene").label,
      ).toBe("The Cartographer's Daughter, act 1");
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
        otherNames: [],
        summary: "A cartographer.",
        imageUrl: null,
        imageCrop: null,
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
      expect(byTitle("A price in salt")).toEqual({
        kind: "scene",
        id: expect.any(String),
        title: "A price in salt",
        workSlug: "the-cartographers-daughter",
        label: "The Cartographer's Daughter, chapter 1",
        summary: null,
      });
      // 5 entities, 1 lore article, 1 event, 1 plotline, 1 work, 1 scene.
      expect(res.body).toHaveLength(10);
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
      });
      expect(
        res.body.sourceRelationships
          .map(
            (r: { label: string; targetEntity: { slug: string } }) =>
              `${r.label}:${r.targetEntity.slug}`,
          )
          .sort(),
      ).toEqual([
        "Apprentice:cartographers-guild",
        "member of:cartographers-guild",
      ]);
      expect(res.body.loreArticleEntities).toEqual([
        {
          loreArticle: {
            id: expect.any(String),
            title: "The Flood of Glass",
            slug: "the-flood-of-glass",
            category: "History",
          },
        },
      ]);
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
              id: expect.any(String),
              title: "Lanterns over Saltmere",
              sequenceNumber: 1,
              work: {
                title: "The Cartographer's Daughter",
                slug: "the-cartographers-daughter",
                format: "NOVEL",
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

    it("names the entities that entity reference fields point at, and nothing else", async () => {
      await seedWorld("PUBLIC");
      const ilsa = await prisma.entity.findFirstOrThrow({
        where: { slug: "ilsa-vane" },
      });
      const lantern = await prisma.entity.findFirstOrThrow({
        where: { slug: "the-lantern" },
        include: { item: true },
      });
      await prisma.itemType.update({
        where: { id: lantern.item!.itemTypeId! },
        data: {
          fieldSchema: [
            { key: "captain", label: "Captain", type: "entity_ref" },
            { key: "berth", label: "Berth", type: "text" },
          ],
        },
      });
      await prisma.item.update({
        where: { entityId: lantern.id },
        data: { fields: { captain: ilsa.id, berth: "Saltmere" } },
      });

      const res = await get("/worlds/ashen-reach/entities/the-lantern").expect(
        200,
      );

      expect(res.body.fieldEntities).toEqual([
        {
          id: ilsa.id,
          name: "Ilsa Vane",
          slug: "ilsa-vane",
          type: "CHARACTER",
        },
      ]);
    });

    it("returns 404 for an entity that doesn't exist", async () => {
      await seedWorld("PUBLIC");
      await get("/worlds/ashen-reach/entities/nobody").expect(404);
    });
  });

  describe("lore", () => {
    async function seedLoreTree() {
      const project = await seedWorld("PUBLIC");
      const flood = await prisma.loreArticle.findFirstOrThrow({
        where: { projectId: project.id, slug: "the-flood-of-glass" },
      });
      const religion = await prisma.loreCategory.create({
        data: { projectId: project.id, name: "Religion", sortOrder: 1 },
      });
      await prisma.loreCategory.update({
        where: { projectId_name: { projectId: project.id, name: "History" } },
        data: { sortOrder: 2 },
      });
      const aftermath = await prisma.loreArticle.create({
        data: {
          projectId: project.id,
          title: "The Aftermath",
          slug: "the-aftermath",
          content: "Salt in every well.",
          parentArticleId: flood.id,
          categoryId: religion.id,
          infobox: [{ label: "Duration", value: "Forty years" }],
        },
      });
      await prisma.loreArticle.create({
        data: {
          projectId: project.id,
          title: "Salt Prayers",
          slug: "salt-prayers",
          content: "Said at low tide.",
          parentArticleId: aftermath.id,
        },
      });
    }

    it("lists categories in their set order", async () => {
      await seedLoreTree();

      const res = await get("/worlds/ashen-reach/lore-categories").expect(200);

      expect(res.body).toEqual([
        { id: expect.any(String), name: "Religion", sortOrder: 0 },
        { id: expect.any(String), name: "History", sortOrder: 1 },
      ]);
    });

    it("lists articles with their category and parent for the index tree", async () => {
      await seedLoreTree();

      const res = await get("/worlds/ashen-reach/lore").expect(200);

      expect(
        res.body.map(
          (a: {
            slug: string;
            category: string | null;
            parentArticle: { slug: string } | null;
          }) => [a.slug, a.category, a.parentArticle?.slug ?? null],
        ),
      ).toEqual([
        ["salt-prayers", null, "the-aftermath"],
        ["the-aftermath", "Religion", "the-flood-of-glass"],
        ["the-flood-of-glass", "History", null],
      ]);
    });

    it("returns an article with its breadcrumb chain, infobox, and sub-articles", async () => {
      await seedLoreTree();

      const res = await get("/worlds/ashen-reach/lore/salt-prayers").expect(
        200,
      );
      expect(res.body.ancestors).toEqual([
        { title: "The Flood of Glass", slug: "the-flood-of-glass" },
        { title: "The Aftermath", slug: "the-aftermath" },
      ]);
      expect(res.body.infobox).toEqual([]);

      const parent = await get("/worlds/ashen-reach/lore/the-aftermath").expect(
        200,
      );
      expect({
        category: parent.body.category,
        infobox: parent.body.infobox,
        childArticles: parent.body.childArticles,
      }).toEqual({
        category: "Religion",
        infobox: [{ label: "Duration", value: "Forty years" }],
        childArticles: [
          { title: "Salt Prayers", slug: "salt-prayers", category: null },
        ],
      });
    });
  });
});
