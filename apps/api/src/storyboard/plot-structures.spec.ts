import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { BUILT_IN_PLOT_STRUCTURES, PLOT_STRUCTURE_LIMITS } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { questWorld, type QuestWorld } from "../test/quest-world";

describe("Built-in plot structures", () => {
  const outline = (key: string) =>
    BUILT_IN_PLOT_STRUCTURES.find((s) => s.key === key)!.beats.map(
      ({ name, targetPosition }) => [name, targetPosition],
    );

  it("lists the Hero's Journey's twelve stages, without places", () => {
    expect(outline("HEROS_JOURNEY")).toEqual([
      ["Ordinary World", null],
      ["Call to Adventure", null],
      ["Refusal of the Call", null],
      ["Meeting with the Mentor", null],
      ["Crossing the First Threshold", null],
      ["Tests, Allies, Enemies", null],
      ["Approach to the Inmost Cave", null],
      ["Ordeal", null],
      ["Reward", null],
      ["The Road Back", null],
      ["Resurrection", null],
      ["Return with the Elixir", null],
    ]);
  });

  it("lists Save the Cat's fifteen beats with their places in a novel", () => {
    expect(outline("SAVE_THE_CAT")).toEqual([
      ["Opening Image", 0.005],
      ["Theme Stated", 0.05],
      ["Set-Up", 0.055],
      ["Catalyst", 0.1],
      ["Debate", 0.15],
      ["Break into Two", 0.2],
      ["B Story", 0.22],
      ["Fun and Games", 0.35],
      ["Midpoint", 0.5],
      ["Bad Guys Close In", 0.625],
      ["All Is Lost", 0.75],
      ["Dark Night of the Soul", 0.775],
      ["Break into Three", 0.8],
      ["Finale", 0.895],
      ["Final Image", 0.995],
    ]);
  });

  it("lists the Snowflake Method's ten steps, without places", () => {
    expect(outline("SNOWFLAKE_METHOD")).toEqual([
      ["One-sentence summary", null],
      ["One-paragraph summary", null],
      ["Character summaries", null],
      ["One-page synopsis", null],
      ["Character synopses", null],
      ["Four-page synopsis", null],
      ["Character charts", null],
      ["Scene list", null],
      ["Scene descriptions", null],
      ["First draft", null],
    ]);
  });
});

describe("Plot structures (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module, "STORY");
  });

  const PLOTLINES = "/storyboard/plotlines";
  const STRUCTURES = "/storyboard/structures";

  type Point = {
    id: string;
    title: string;
    label: string | null;
    guidance: string | null;
    targetPosition: number | null;
  };
  type Structure = { id: string; name: string };

  const read = async (path: string) =>
    (await world.call("get", path).expect(200)).body;
  const pointsOf = async (slug: string): Promise<Point[]> =>
    (await read(`${PLOTLINES}/${slug}`)).plotPoints;
  const point = async (slug: string, body: object): Promise<Point> =>
    (await world.call("post", `${PLOTLINES}/${slug}/points`, body).expect(201))
      .body;

  /** Undoes the newest action that did this to a record of this kind. */
  async function undoLast(
    operation: "CREATE" | "UPDATE" | "DELETE",
    targetModel: "Plotline" | "PlotPoint" | "PlotStructure",
  ) {
    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId: world.projectId, operation, targetModel },
      orderBy: { sequence: "desc" },
    });
    return world.call("post", `/history/${entry.id}/undo`);
  }

  /** A plotline of three points, saved as the structure "Heist". */
  async function heist(): Promise<Structure> {
    await world.call("post", PLOTLINES, { name: "The Vault" }).expect(201);
    await point("the-vault", {
      sequenceNumber: 1,
      title: "Ilsa finds the plans",
      label: "The Job",
      description: "In the harbor office.",
      guidance: "Say what is worth stealing.",
      targetPosition: 0.1,
    });
    await point("the-vault", { sequenceNumber: 2, title: "The Crew" });
    await point("the-vault", {
      sequenceNumber: 3,
      title: "The Double Cross",
      targetPosition: 0.8,
    });
    return (
      await world
        .call("post", STRUCTURES, { name: "Heist", plotlineSlug: "the-vault" })
        .expect(201)
    ).body;
  }

  const HEIST_BEATS = [
    {
      name: "The Job",
      guidance: "Say what is worth stealing.",
      targetPosition: 0.1,
    },
    { name: "The Crew", guidance: null, targetPosition: null },
    { name: "The Double Cross", guidance: null, targetPosition: 0.8 },
  ];

  describe("starting a plotline", () => {
    it.each(BUILT_IN_PLOT_STRUCTURES.map((s) => [s.name, s] as const))(
      "gives a plotline started from the %s an empty plot point for each beat",
      async (_name, structure) => {
        const created = await world
          .call("post", PLOTLINES, {
            name: "Main Arc",
            builtInStructure: structure.key,
          })
          .expect(201);

        const stored = await read(`${PLOTLINES}/main-arc`);
        expect(stored.structureName).toBe(structure.name);
        expect(stored.plotPoints).toEqual(
          structure.beats.map(({ name, guidance, targetPosition }, index) =>
            expect.objectContaining({
              sequenceNumber: index + 1,
              title: name,
              label: name,
              guidance,
              targetPosition,
              description: null,
              sceneId: null,
              scenePlace: null,
            }),
          ),
        );
        expect(created.body.plotPoints).toEqual(stored.plotPoints);
      },
    );

    it("copies the beats of the writer's own structure", async () => {
      const structure = await heist();

      await world
        .call("post", PLOTLINES, {
          name: "The Mint",
          structureId: structure.id,
        })
        .expect(201);

      const mint = await read(`${PLOTLINES}/the-mint`);
      expect(mint.structureName).toBe("Heist");
      expect(mint.plotPoints).toMatchObject(
        HEIST_BEATS.map(({ name, ...beat }) => ({
          title: name,
          label: name,
          ...beat,
          description: null,
        })),
      );
    });

    it("starts blank without a structure", async () => {
      const res = await world
        .call("post", PLOTLINES, { name: "Main Arc" })
        .expect(201);

      expect(res.body).toMatchObject({ structureName: null, plotPoints: [] });
    });

    it("is one change, which one undo reverses with every plot point", async () => {
      await world
        .call("post", PLOTLINES, {
          name: "Main Arc",
          builtInStructure: "SAVE_THE_CAT",
        })
        .expect(201);

      const operations = await prisma.ledgerEntry.groupBy({
        by: ["operationId"],
        where: {
          projectId: world.projectId,
          targetModel: { in: ["Plotline", "PlotPoint"] },
        },
        _count: true,
      });
      expect(operations).toEqual([
        { operationId: expect.any(String), _count: 16 },
      ]);

      expect((await undoLast("CREATE", "Plotline")).status).toBe(200);

      expect(await read(PLOTLINES)).toEqual([]);
      expect(await prisma.plotPoint.count()).toBe(0);
    });

    it("keeps the plotline when a beat was filled in before the undo", async () => {
      await world
        .call("post", PLOTLINES, {
          name: "Main Arc",
          builtInStructure: "HEROS_JOURNEY",
        })
        .expect(201);
      const [first] = await pointsOf("main-arc");
      await world
        .call("patch", `/storyboard/points/${first!.id}`, {
          description: "Ilsa mends nets in Saltmere.",
        })
        .expect(200);

      expect((await undoLast("CREATE", "Plotline")).status).toBe(409);

      const points = await pointsOf("main-arc");
      expect(points).toHaveLength(12);
      expect(points[0]).toMatchObject({
        description: "Ilsa mends nets in Saltmere.",
      });
    });

    it.each([
      [
        "both kinds of structure",
        { builtInStructure: "SAVE_THE_CAT", structureId: "any" },
        400,
      ],
      ["an unknown built-in structure", { builtInStructure: "KISHO" }, 400],
      ["null as the built-in structure", { builtInStructure: null }, 400],
      ["null as the structure", { structureId: null }, 400],
      ["a structure that doesn't exist", { structureId: "missing" }, 404],
    ])("refuses %s and creates nothing", async (_what, choice, status) => {
      await world
        .call("post", PLOTLINES, { name: "Main Arc", ...choice })
        .expect(status);

      expect(await read(PLOTLINES)).toEqual([]);
    });
  });

  describe("another world's structure", () => {
    let foreignId: string;

    beforeEach(async () => {
      const other = await prisma.project.create({
        data: {
          ownerId: world.owner.userId,
          name: "Other World",
          slug: "other-world",
        },
      });
      foreignId = (
        await prisma.plotStructure.create({
          data: {
            projectId: other.id,
            name: "Elsewhere",
            beats: [{ name: "Start", guidance: null, targetPosition: null }],
          },
        })
      ).id;
    });

    it("is not found, whatever a request asks for", async () => {
      const path = `${STRUCTURES}/${foreignId}`;

      await world.call("get", path).expect(404);
      await world.call("patch", path, { name: "Mine" }).expect(404);
      await world.call("delete", path).expect(404);
      await world
        .call("post", PLOTLINES, { name: "Main Arc", structureId: foreignId })
        .expect(404);

      expect((await read(STRUCTURES)).own).toEqual([]);
      expect(await prisma.plotStructure.findMany()).toMatchObject([
        { id: foreignId, name: "Elsewhere" },
      ]);
    });
  });

  describe("saving a plotline as a structure", () => {
    it("keeps the beats' names, guidance, and places, and none of the story", async () => {
      const structure = await heist();

      expect(await read(`${STRUCTURES}/${structure.id}`)).toEqual({
        id: structure.id,
        projectId: world.projectId,
        name: "Heist",
        description: null,
        beats: HEIST_BEATS,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    it("lists it after the built-in structures, by name", async () => {
      await heist();
      await world
        .call("post", STRUCTURES, {
          name: "Caper",
          description: "Light and quick.",
          plotlineSlug: "the-vault",
        })
        .expect(201);

      const list = await read(STRUCTURES);

      expect(list.builtIn).toEqual(BUILT_IN_PLOT_STRUCTURES);
      expect(list.own).toMatchObject([
        { name: "Caper", description: "Light and quick." },
        { name: "Heist", description: null },
      ]);
    });

    it("refuses a plotline without plot points", async () => {
      await world.call("post", PLOTLINES, { name: "Empty" }).expect(201);

      const res = await world
        .call("post", STRUCTURES, { name: "Heist", plotlineSlug: "empty" })
        .expect(400);

      expect(res.body.message).toBe(
        "This plotline has no plot points, so there is nothing to save as a structure.",
      );
    });

    it("refuses a plotline with more plot points than a structure holds", async () => {
      const { body: plotline } = await world
        .call("post", PLOTLINES, { name: "Long" })
        .expect(201);
      await prisma.plotPoint.createMany({
        data: Array.from({ length: 61 }, (_, index) => ({
          projectId: world.projectId,
          plotlineId: plotline.id,
          sequenceNumber: index + 1,
          title: `Beat ${index + 1}`,
        })),
      });

      const res = await world
        .call("post", STRUCTURES, { name: "Long", plotlineSlug: "long" })
        .expect(400);

      expect(res.body.message).toBe(
        "A structure holds up to 60 beats, and this plotline has 61 plot points.",
      );
    });

    it("refuses a name another structure has, and a plotline that doesn't exist", async () => {
      await heist();

      const taken = await world
        .call("post", STRUCTURES, { name: "Heist", plotlineSlug: "the-vault" })
        .expect(409);
      await world
        .call("post", STRUCTURES, { name: "Other", plotlineSlug: "missing" })
        .expect(404);

      expect(taken.body.message).toBe(
        'A plot structure called "Heist" already exists.',
      );
      expect((await read(STRUCTURES)).own).toHaveLength(1);
    });
  });

  describe("editing and deleting a structure", () => {
    it("changes no plotline made from it", async () => {
      const structure = await heist();
      await world
        .call("post", PLOTLINES, {
          name: "The Mint",
          structureId: structure.id,
        })
        .expect(201);
      const plotlines = async () =>
        Promise.all(
          ["the-vault", "the-mint"].map((slug) => read(`${PLOTLINES}/${slug}`)),
        );
      const before = await plotlines();

      const edited = await world
        .call("patch", `${STRUCTURES}/${structure.id}`, {
          name: "Big Heist",
          beats: [{ name: "The Plan", targetPosition: 0.2 }],
        })
        .expect(200);
      expect(edited.body).toMatchObject({
        name: "Big Heist",
        beats: [{ name: "The Plan", guidance: null, targetPosition: 0.2 }],
      });
      expect(await plotlines()).toEqual(before);

      await world.call("delete", `${STRUCTURES}/${structure.id}`).expect(204);
      expect(await plotlines()).toEqual(before);
      expect((await read(STRUCTURES)).own).toEqual([]);
    });

    it("can be undone, one change at a time", async () => {
      const structure = await heist();
      const path = `${STRUCTURES}/${structure.id}`;
      const original = await read(path);
      await world
        .call("patch", path, { description: "Quick.", beats: [{ name: "Go" }] })
        .expect(200);
      await world.call("delete", path).expect(204);

      expect((await undoLast("DELETE", "PlotStructure")).status).toBe(200);
      expect(await read(path)).toMatchObject({
        name: "Heist",
        description: "Quick.",
        beats: [{ name: "Go", guidance: null, targetPosition: null }],
      });

      expect((await undoLast("UPDATE", "PlotStructure")).status).toBe(200);
      expect(await read(path)).toEqual({
        ...original,
        updatedAt: expect.any(String),
      });
    });

    it("names the structure and its beats in the world's history", async () => {
      const { id } = await heist();
      await world
        .call("patch", `${STRUCTURES}/${id}`, {
          beats: [...HEIST_BEATS, { name: "The Getaway" }],
        })
        .expect(200);
      await world.call("delete", `${STRUCTURES}/${id}`).expect(204);

      const { entries } = await read(`/history?targetId=${id}`);

      expect(
        entries.map((entry: { summary: string }) => entry.summary),
      ).toEqual([
        "Deleted plot structure Heist",
        "Added beat The Getaway",
        "Created plot structure Heist",
      ]);
    });

    it.each([
      ["no beats", { beats: [] }],
      [
        "more beats than a structure holds",
        {
          beats: Array.from(
            { length: PLOT_STRUCTURE_LIMITS.beats + 1 },
            () => ({ name: "Beat" }),
          ),
        },
      ],
      ["a beat without a name", { beats: [{ name: "  " }] }],
      [
        "a place after the end",
        { beats: [{ name: "A", targetPosition: 1.1 }] },
      ],
      ["a place sent as text", { beats: [{ name: "A", targetPosition: "0" }] }],
      ["null as the beats", { beats: null }],
      ["null as the name", { name: null }],
    ])("refuses %s", async (_what, change) => {
      const { id } = await heist();

      await world.call("patch", `${STRUCTURES}/${id}`, change).expect(400);

      expect(await read(`${STRUCTURES}/${id}`)).toMatchObject({
        name: "Heist",
        beats: HEIST_BEATS,
      });
    });
  });

  describe("where a plot point's scene falls", () => {
    let workId: string;
    let scenes: string[];

    /** Four scenes over two chapters, the second chapter created first. */
    beforeEach(async () => {
      await world.call("post", PLOTLINES, { name: "Main Arc" }).expect(201);
      const { body: work } = await world
        .call("post", "/storyboard/works", {
          title: "Low Tide",
          chronologicalOrder: 1,
          releaseOrder: 1,
        })
        .expect(201);
      workId = work.id;
      const scenesOf = async (sequenceNumber: number, titles: string[]) => {
        const { body: chapter } = await world
          .call("post", "/storyboard/works/low-tide/chapters", {
            title: `Part ${sequenceNumber}`,
            sequenceNumber,
          })
          .expect(201);
        const ids: string[] = [];
        for (const [index, title] of titles.entries()) {
          const { id } = await prisma.scene.create({
            data: {
              projectId: world.projectId,
              chapterId: chapter.id,
              title,
              sequenceNumber: index + 1,
            },
          });
          ids.push(id);
        }
        return ids;
      };
      const later = await scenesOf(2, ["Storm", "Calm"]);
      scenes = [...(await scenesOf(1, ["Nets", "Letter"])), ...later];
    });

    const place = (position: number, countedIn: string) => ({
      position,
      countedIn,
      work: { id: workId, title: "Low Tide", slug: "low-tide" },
    });

    it("is counted in scenes until the work has words, and then in words", async () => {
      const created = await point("main-arc", {
        sequenceNumber: 1,
        title: "Storm",
        sceneId: scenes[2],
      });
      expect(created).toMatchObject({ scenePlace: place(0.625, "scenes") });

      for (const [index, wordCount] of [100, 100, 600, 200].entries()) {
        await prisma.scene.update({
          where: { id: scenes[index] },
          data: { wordCount },
        });
      }

      expect(await pointsOf("main-arc")).toMatchObject([
        { scenePlace: place(0.5, "words") },
      ]);
    });

    it("follows a new scene and is null once the scene is taken away", async () => {
      const { id } = await point("main-arc", {
        sequenceNumber: 1,
        title: "Storm",
      });
      const change = async (sceneId: string | null) =>
        (
          await world
            .call("patch", `/storyboard/points/${id}`, { sceneId })
            .expect(200)
        ).body.scenePlace;

      expect(await change(scenes[0]!)).toEqual(place(0.125, "scenes"));
      expect(await change(null)).toBeNull();
    });
  });

  describe("a plot point's guidance and usual place", () => {
    it("can be set, changed, and cleared", async () => {
      await world.call("post", PLOTLINES, { name: "Main Arc" }).expect(201);
      const { id } = await point("main-arc", {
        sequenceNumber: 1,
        title: "Storm",
        guidance: "Raise the stakes.",
        targetPosition: 0.5,
      });
      const change = async (body: object) => {
        const res = await world
          .call("patch", `/storyboard/points/${id}`, body)
          .expect(200);
        const { guidance, targetPosition } = res.body;
        return { guidance, targetPosition };
      };

      expect(await change({ targetPosition: 0 })).toEqual({
        guidance: "Raise the stakes.",
        targetPosition: 0,
      });
      expect(await change({ guidance: null, targetPosition: null })).toEqual({
        guidance: null,
        targetPosition: null,
      });
    });

    it.each([-0.1, 1.5, "0.5"])(
      "refuses %j as the usual place",
      async (targetPosition) => {
        await world.call("post", PLOTLINES, { name: "Main Arc" }).expect(201);

        await world
          .call("post", `${PLOTLINES}/main-arc/points`, {
            sequenceNumber: 1,
            title: "Storm",
            targetPosition,
          })
          .expect(400);

        expect(await pointsOf("main-arc")).toEqual([]);
      },
    );
  });

  describe("what the history stores for an undo", () => {
    const restored = async (targetId: string, operation: string) => {
      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { targetId, operation: operation as "UPDATE" },
        orderBy: { sequence: "desc" },
      });
      return JSON.stringify(entry.restoreData);
    };

    it("names no column that 0.15 lacks when a plotline without a structure is deleted", async () => {
      const { body } = await world
        .call("post", PLOTLINES, { name: "Main Arc" })
        .expect(201);
      await point("main-arc", { sequenceNumber: 1, title: "Storm" });
      await world.call("delete", `${PLOTLINES}/main-arc`).expect(204);

      const stored = await restored(body.id, "DELETE");
      expect(stored).toContain("Storm");
      expect(stored).not.toMatch(/structureName|guidance|targetPosition/);

      expect((await undoLast("DELETE", "Plotline")).status).toBe(200);
      expect(await pointsOf("main-arc")).toMatchObject([
        { title: "Storm", guidance: null, targetPosition: null },
      ]);
    });

    it("brings back a deleted plotline's structure name, guidance, and places", async () => {
      await world
        .call("post", PLOTLINES, {
          name: "Main Arc",
          builtInStructure: "SAVE_THE_CAT",
        })
        .expect(201);
      const before = await read(`${PLOTLINES}/main-arc`);
      await world.call("delete", `${PLOTLINES}/main-arc`).expect(204);

      expect((await undoLast("DELETE", "Plotline")).status).toBe(200);

      expect(await read(`${PLOTLINES}/main-arc`)).toEqual({
        ...before,
        updatedAt: expect.any(String),
      });
    });

    it("names only the changed column when a beat's guidance is edited", async () => {
      await world
        .call("post", PLOTLINES, {
          name: "Main Arc",
          builtInStructure: "SAVE_THE_CAT",
        })
        .expect(201);
      const [first] = await pointsOf("main-arc");
      const path = `/storyboard/points/${first!.id}`;
      await world.call("patch", path, { guidance: "Mine." }).expect(200);

      const stored = await restored(first!.id, "UPDATE");
      expect(stored).toContain("guidance");
      expect(stored).not.toContain("targetPosition");

      expect((await undoLast("UPDATE", "PlotPoint")).status).toBe(200);
      expect((await pointsOf("main-arc"))[0]).toMatchObject({
        guidance: first!.guidance,
        targetPosition: first!.targetPosition,
      });
    });
  });

  describe("who sees them", () => {
    it("lets an Author use them and refuses a player every route", async () => {
      const { id } = await heist();
      const ravi = await world.join("AUTHOR", "Ravi");
      const mira = await world.join("PLAYER", "Mira");
      const path = `${STRUCTURES}/${id}`;

      await world.as(ravi, "get", STRUCTURES).expect(200);
      const refused = await Promise.all([
        world.as(mira, "get", STRUCTURES),
        world.as(mira, "get", path),
        world.as(mira, "post", STRUCTURES, {
          name: "Mine",
          plotlineSlug: "the-vault",
        }),
        world.as(mira, "patch", path, { name: "Mine" }),
        world.as(mira, "delete", path),
        world.as(mira, "post", PLOTLINES, {
          name: "Mine",
          builtInStructure: "SAVE_THE_CAT",
        }),
      ]);

      expect(refused.map((res) => res.status)).toEqual([
        403, 403, 403, 403, 403, 403,
      ]);
      for (const { text } of refused) expect(text).not.toContain("Heist");
    });

    it("hides an Author's own structures and plotlines from them once they are a player", async () => {
      const ravi = await world.join("AUTHOR", "Ravi");
      const asRavi = (...args: Parameters<QuestWorld["call"]>) =>
        world.as(ravi, ...args);
      await asRavi("post", PLOTLINES, {
        name: "Zqxheist",
        builtInStructure: "SAVE_THE_CAT",
      }).expect(201);
      const save = async (name: string) =>
        (
          await asRavi("post", STRUCTURES, {
            name,
            description: "zqxheist outline",
            plotlineSlug: "zqxheist",
          }).expect(201)
        ).body as Structure;
      const kept = await save("Zqxheist kept");
      const gone = await save("Zqxheist gone");
      await asRavi("patch", `${STRUCTURES}/${kept.id}`, {
        beats: [{ name: "Zqxheist beat", guidance: "zqxheist guidance" }],
      }).expect(200);
      await asRavi("delete", `${STRUCTURES}/${gone.id}`).expect(204);
      const entries = await prisma.ledgerEntry.findMany({
        where: { projectId: world.projectId, actorUserId: ravi.userId },
        select: { id: true },
      });
      expect(entries).toHaveLength(20);

      await prisma.worldMember.update({
        where: { id: ravi.memberId },
        data: { role: "PLAYER", isAdmin: false },
      });

      const history = await asRavi("get", "/history?limit=200").expect(200);
      const responses = [
        history,
        ...(await Promise.all([
          asRavi("get", `/history?targetId=${kept.id}`),
          asRavi("get", "/search?q=heist"),
          asRavi("get", "/export"),
          asRavi("get", STRUCTURES),
          asRavi("get", `${STRUCTURES}/${kept.id}`),
          ...entries.map(({ id }) => asRavi("get", `/history/${id}`)),
        ])),
      ];
      expect(
        responses
          .map(({ text }) => text)
          .filter((text) => /zqxheist|Midpoint/i.test(text)),
      ).toEqual([]);
      // The entries about the deleted structure name neither it nor its beats.
      expect(
        history.body.entries.map(
          (entry: { targetId: string }) => entry.targetId,
        ),
      ).not.toContain(kept.id);
    });

    it("keeps structures, guidance, and usual places off the public wiki", async () => {
      await heist();
      await prisma.project.update({
        where: { id: world.projectId },
        data: { visibility: "PUBLIC" },
      });

      for (const page of ["storyboard", "plotlines/the-vault"]) {
        const wiki = await request(app.getHttpServer())
          .get(`/v1/worlds/${world.slug}/${page}`)
          .expect(200);

        expect(wiki.text).toContain("The Vault");
        expect(wiki.text).not.toMatch(
          /Heist|worth stealing|guidance|targetPosition|structureName|scenePlace/,
        );
      }
    });
  });

  describe("on the public wiki", () => {
    /** The wiki's answer, after making the world public. */
    const wiki = async (path: string) => {
      await prisma.project.update({
        where: { id: world.projectId },
        data: { visibility: "PUBLIC" },
      });
      return (
        await request(app.getHttpServer())
          .get(`/v1/worlds/${world.slug}${path}`)
          .expect(200)
      ).body;
    };
    const numbered = (points: { sequenceNumber: number; title: string }[]) =>
      points.map(({ sequenceNumber, title }) => [sequenceNumber, title]);
    const change = (id: string, body: object) =>
      world.call("patch", `/storyboard/points/${id}`, body).expect(200);

    /** Main Arc, started from the Hero's Journey, and its points' ids. */
    async function journey(): Promise<string[]> {
      await world
        .call("post", PLOTLINES, {
          name: "Main Arc",
          builtInStructure: "HEROS_JOURNEY",
        })
        .expect(201);
      return (await pointsOf("main-arc")).map(({ id }) => id);
    }

    it("leaves out the plot points nothing was written in, and numbers the rest without gaps", async () => {
      const ids = await journey();
      const ilsa = await world.entity("CHARACTER", "Ilsa Vane");
      const dock = await world.entity("LOCATION", "Saltmere Dock");
      const { body: event } = await world
        .call("post", "/timeline", { name: "The Flood", date: "1182-01-01" })
        .expect(201);
      await change(ids[1]!, { description: "A letter comes by boat." });
      await change(ids[3]!, { entitySlugs: [ilsa.slug] });
      await change(ids[4]!, { locationSlug: dock.slug });
      await change(ids[7]!, { timelineEventId: event.id });
      await change(ids[8]!, { title: "Ilsa finds the atlas" });
      await point("main-arc", { title: "Ilsa writes home", label: "climax" });
      await point("main-arc", { title: "Ilsa sails" });
      // Nothing is written in these: blank text, and the label in other case.
      await change(ids[5]!, { description: "  " });
      await change(ids[9]!, { title: " the road back " });

      const shown = [
        [1, "Call to Adventure"],
        [2, "Meeting with the Mentor"],
        [3, "Crossing the First Threshold"],
        [4, "Ordeal"],
        [5, "Ilsa finds the atlas"],
        [6, "Ilsa writes home"],
        [7, "Ilsa sails"],
      ];
      expect(numbered((await wiki("/plotlines/main-arc")).plotPoints)).toEqual(
        shown,
      );
      expect(
        numbered((await wiki("/storyboard")).plotlines[0].plotPoints),
      ).toEqual(shown);
      expect(
        (await wiki("/entities/ilsa-vane")).plotPointEntities.map(
          (link: { plotPoint: { sequenceNumber: number; title: string } }) =>
            numbered([link.plotPoint])[0],
        ),
      ).toEqual([[2, "Meeting with the Mentor"]]);
      expect(await pointsOf("main-arc")).toHaveLength(14);
    });

    it("names no unwritten plot point in any response", async () => {
      await journey();

      for (const path of [
        "",
        "/storyboard",
        "/plotlines/main-arc",
        "/search-index",
        "/galaxy",
      ]) {
        expect(JSON.stringify(await wiki(path))).not.toMatch(
          /Ordinary World|Ordeal|Elixir|Hero's Journey|guidance|targetPosition|structureName/,
        );
      }
    });

    it("shows a plot point once something is written in it, and hides it when that is taken away", async () => {
      const [first] = await journey();
      const shown = async () =>
        numbered((await wiki("/plotlines/main-arc")).plotPoints);

      expect(await shown()).toEqual([]);
      await change(first!, { description: "Ilsa mends nets." });
      expect(await shown()).toEqual([[1, "Ordinary World"]]);
      await change(first!, { description: null });
      expect(await shown()).toEqual([]);
      await change(first!, { title: "Ilsa mends nets" });
      expect(await shown()).toEqual([[1, "Ilsa mends nets"]]);
      await change(first!, { label: "Ilsa mends nets" });
      expect(await shown()).toEqual([]);
    });

    it("leaves out a plot point that links only to a record the public can't see", async () => {
      const [first, second] = await journey();
      const spy = await world.entity("CHARACTER", "Hidden Spy", {
        secret: true,
      });
      const ilsa = await world.entity("CHARACTER", "Ilsa Vane");
      await change(first!, { entitySlugs: [spy.slug] });
      await change(second!, { entitySlugs: [spy.slug, ilsa.slug] });

      const { plotPoints } = await wiki("/plotlines/main-arc");

      expect(numbered(plotPoints)).toEqual([[1, "Call to Adventure"]]);
      expect(JSON.stringify(plotPoints)).not.toContain("Hidden Spy");
    });

    it("goes by the same rule in a plotline that was started blank", async () => {
      await world.call("post", PLOTLINES, { name: "By Hand" }).expect(201);
      await point("by-hand", { title: "The debt" });
      await point("by-hand", { title: "The storm", label: "midpoint" });
      await point("by-hand", { title: "Climax", label: "climax" });

      expect(numbered((await wiki("/plotlines/by-hand")).plotPoints)).toEqual([
        [1, "The debt"],
        [2, "The storm"],
      ]);
    });

    it("leaves out unwritten plot points made from the writer's own structure", async () => {
      const { id } = await heist();
      await world
        .call("post", PLOTLINES, { name: "The Mint", structureId: id })
        .expect(201);
      const crew = (await pointsOf("the-mint"))[1]!;
      // This beat has no guidance or usual place, only its label.
      expect(crew).toMatchObject({ title: "The Crew", guidance: null });

      expect((await wiki("/plotlines/the-mint")).plotPoints).toEqual([]);
      await change(crew.id, { description: "Five of them." });
      expect(numbered((await wiki("/plotlines/the-mint")).plotPoints)).toEqual([
        [1, "The Crew"],
      ]);
    });
  });

  describe("the Loreum-History-Entry header", () => {
    it("names the entry that undoes a plotline started from a structure", async () => {
      const res = await world
        .call("post", PLOTLINES, {
          name: "Main Arc",
          builtInStructure: "SAVE_THE_CAT",
        })
        .expect(201);

      await world.undo(res).expect(200);

      expect(await read(PLOTLINES)).toEqual([]);
      expect(await prisma.plotPoint.count()).toBe(0);
    });

    it("names the entry that brings a deleted structure back", async () => {
      const { id } = await heist();
      const res = await world.call("delete", `${STRUCTURES}/${id}`).expect(204);

      await world.undo(res).expect(200);

      expect((await read(STRUCTURES)).own).toMatchObject([
        { id, name: "Heist", beats: HEIST_BEATS },
      ]);
    });

    it("names the entry of every other plotline, plot point, and structure write", async () => {
      const entry = async (res: { headers: Record<string, string> }) => {
        const { operation, targetModel } =
          await prisma.ledgerEntry.findUniqueOrThrow({
            where: { id: res.headers["loreum-history-entry"] },
          });
        return `${operation} ${targetModel}`;
      };
      const { id: structureId } = await heist();
      const arc = `${PLOTLINES}/the-vault`;
      const [first, second, third] = await pointsOf("the-vault");
      const writes = [
        ["post", PLOTLINES, { name: "Blank" }],
        ["patch", arc, { description: "A bank under the sea." }],
        ["post", `${arc}/points`, { title: "The Getaway" }],
        ["patch", `/storyboard/points/${first!.id}`, { title: "The plans" }],
        ["delete", `/storyboard/points/${third!.id}`, undefined],
        ["post", STRUCTURES, { name: "Caper", plotlineSlug: "the-vault" }],
        ["patch", `${STRUCTURES}/${structureId}`, { name: "Big Heist" }],
      ] as const;

      const recorded: string[] = [];
      for (const [method, path, body] of writes) {
        recorded.push(await entry(await world.call(method, path, body)));
      }
      const last = (await pointsOf("the-vault")).at(-1)!;
      recorded.push(
        await entry(
          await world.call("put", `${arc}/points/order`, {
            plotPointIds: [last.id, second!.id, first!.id],
          }),
        ),
      );
      recorded.push(await entry(await world.call("delete", arc)));

      expect(recorded).toEqual([
        "CREATE Plotline",
        "UPDATE Plotline",
        "CREATE PlotPoint",
        "UPDATE PlotPoint",
        "DELETE PlotPoint",
        "CREATE PlotStructure",
        "UPDATE PlotStructure",
        "UPDATE PlotlineOutline",
        "DELETE Plotline",
      ]);
    });
  });

  it("refuses to store a beat list or usual place outside the limits, whoever writes it", async () => {
    const { id } = await heist();
    const [first] = await pointsOf("the-vault");

    await expect(
      prisma.plotStructure.update({ where: { id }, data: { beats: [] } }),
    ).rejects.toThrow(/plot_structures_beats_check/);
    await expect(
      prisma.plotPoint.update({
        where: { id: first!.id },
        data: { targetPosition: 2 },
      }),
    ).rejects.toThrow(/plot_points_target_position_check/);
  });
});
