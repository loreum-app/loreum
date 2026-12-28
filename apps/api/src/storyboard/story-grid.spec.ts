import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { StoryGrid } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { clientId, questWorld, type QuestWorld } from "../test/quest-world";

describe("Story grid (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;

  beforeAll(async () => {
    process.env.QUESTS_ENABLED = "true";
    process.env.COLLABORATION_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    delete process.env.QUESTS_ENABLED;
    delete process.env.COLLABORATION_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module, "VIDEO_GAME");
  });

  const create = async (path: string, body: object) =>
    (await world.call("post", path, body).expect(201)).body as {
      id: string;
      slug: string;
    };
  const work = (title: string) =>
    create("/storyboard/works", {
      title,
      format: "GAME",
      chronologicalOrder: 1,
      releaseOrder: 1,
    });
  const part = (workSlug: string, title: string, sequenceNumber: number) =>
    create(`/storyboard/works/${workSlug}/chapters`, { title, sequenceNumber });
  const scene = (chapterId: string, title: string, extra: object = {}) =>
    create("/storyboard/scenes", {
      chapterId,
      title,
      sequenceNumber: 1,
      ...extra,
    });
  const plotline = (name: string) => create("/storyboard/plotlines", { name });
  const read = async (workSlug: string): Promise<StoryGrid> =>
    (await world.call("get", `/storyboard/works/${workSlug}/grid`).expect(200))
      .body;

  describe("reading a work", () => {
    it("lists scenes in reading order with who, what, and where they hold", async () => {
      const mara = await world.entity("CHARACTER", "Mara Voss");
      const ivo = await world.entity("CHARACTER", "Ivo");
      await world.entity("CHARACTER", "Nobody");
      const gate = await world.entity("LOCATION", "Gate");
      const harbor = await world.entity("LOCATION", "Harbor");
      const heist = await plotline("The heist");
      const debt = await plotline("The debt");
      const unused = await plotline("The storm");
      const game = await work("Lamp oil");
      const second = await part(game.slug, "The harbor", 2);
      const first = await part(game.slug, "The gate", 1);
      const leave = await scene(second.id, "Leave");
      const arrive = await scene(first.id, "Arrive", {
        povCharacterSlugs: [mara.slug],
        characterSlugs: [ivo.slug],
        locationSlugs: [harbor.slug, gate.slug],
        plotlineSlugs: [debt.slug, heist.slug],
      });
      await world
        .call("post", `/storyboard/plotlines/${unused.slug}/points`, {
          title: "Clouds gather",
          sceneId: leave.id,
        })
        .expect(201);
      const other = await work("Another game");
      await scene((await part(other.slug, "Elsewhere", 1)).id, "Not here");

      const grid = await read(game.slug);

      expect(grid).toEqual({
        work: {
          id: game.id,
          title: "Lamp oil",
          slug: game.slug,
          format: "GAME",
        },
        characters: [
          {
            id: ivo.id,
            name: "Ivo",
            slug: "ivo",
            type: "CHARACTER",
            itemTypeSlug: null,
          },
          {
            id: mara.id,
            name: "Mara Voss",
            slug: "mara-voss",
            type: "CHARACTER",
            itemTypeSlug: null,
          },
        ],
        plotlines: [
          { id: debt.id, name: "The debt", slug: "the-debt" },
          { id: heist.id, name: "The heist", slug: "the-heist" },
          { id: unused.id, name: "The storm", slug: "the-storm" },
        ],
        places: [
          { id: gate.id, name: "Gate", slug: "gate" },
          { id: harbor.id, name: "Harbor", slug: "harbor" },
        ],
        parts: [
          {
            id: first.id,
            title: "The gate",
            sequenceNumber: 1,
            scenes: [
              {
                id: arrive.id,
                title: "Arrive",
                draftStatus: "outline",
                characters: expect.arrayContaining([
                  { id: mara.id, isPov: true, role: null },
                  { id: ivo.id, isPov: false, role: null },
                ]),
                plotlines: [debt.id, heist.id],
                plotPoints: [],
                places: [harbor.id, gate.id],
              },
            ],
            quests: [],
          },
          {
            id: second.id,
            title: "The harbor",
            sequenceNumber: 2,
            scenes: [
              {
                id: leave.id,
                title: "Leave",
                draftStatus: "outline",
                characters: [],
                plotlines: [],
                plotPoints: [{ plotlineId: unused.id, title: "Clouds gather" }],
                places: [],
              },
            ],
            quests: [],
          },
        ],
      });
      expect(grid.parts[0]!.scenes[0]!.characters).toHaveLength(2);
    });

    it("lists a mission's quests with their giver, characters, speakers, and places", async () => {
      const giver = await world.entity("CHARACTER", "Giver");
      const helper = await world.entity("CHARACTER", "Helper");
      const speaker = await world.entity("CHARACTER", "Speaker");
      const guild = await world.entity("ORGANIZATION", "Guild");
      const gate = await world.entity("LOCATION", "Gate");
      const cellar = await world.entity("LOCATION", "Cellar");
      const game = await work("Lamp oil");
      const mission = await part(game.slug, "The gate", 1);
      const talk = await create("/conversations", { name: "Small talk" });
      await world
        .call("patch", `/conversations/${talk.slug}/lines`, {
          lines: [
            {
              id: clientId("linehello"),
              kind: "LINE",
              speakerId: speaker.id,
              text: "Hello.",
            },
          ],
        })
        .expect(200);
      const oil = await create("/quests", { name: "Fetch oil" });
      await world
        .call("patch", `/quests/${oil.slug}`, {
          giverId: giver.id,
          locationId: gate.id,
          chapterId: mission.id,
        })
        .expect(200);
      await world
        .call("patch", `/quests/${oil.slug}/flow`, {
          nodes: [
            {
              id: clientId("cardcellar"),
              kind: "STEP",
              title: "Search the cellar",
              x: 0,
              y: 0,
              locationId: cellar.id,
              characterIds: [helper.id, giver.id],
            },
            {
              id: clientId("cardtalk"),
              kind: "CONVERSATION",
              conversationId: talk.id,
              x: 0,
              y: 200,
            },
          ],
        })
        .expect(200);
      const guildQuest = await create("/quests", { name: "Guild work" });
      await world
        .call("patch", `/quests/${guildQuest.slug}`, {
          giverId: guild.id,
          chapterId: mission.id,
        })
        .expect(200);
      await create("/quests", { name: "In no mission" });

      const grid = await read(game.slug);

      expect(grid.parts[0]!.quests).toEqual([
        {
          id: oil.id,
          name: "Fetch oil",
          slug: "fetch-oil",
          giverId: giver.id,
          characters: [giver.id, helper.id, speaker.id],
          places: [gate.id, cellar.id],
        },
        {
          id: guildQuest.id,
          name: "Guild work",
          slug: "guild-work",
          giverId: null,
          characters: [],
          places: [],
        },
      ]);
      expect(grid.characters.map(({ name }) => name)).toEqual([
        "Giver",
        "Helper",
        "Speaker",
      ]);
      expect(grid.places.map(({ name }) => name)).toEqual(["Cellar", "Gate"]);
    });

    it("answers 404 for a work that doesn't exist", async () => {
      await world.call("get", "/storyboard/works/nothing/grid").expect(404);
    });

    it("is refused to players", async () => {
      const game = await work("Lamp oil");
      const player = await world.join("PLAYER", "pat");

      const res = await world.as(
        player,
        "get",
        `/storyboard/works/${game.slug}/grid`,
      );

      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain("Lamp oil");
    });
  });

  describe("changing one entry of a scene", () => {
    let sceneId: string;

    beforeEach(async () => {
      for (const name of ["Mara", "Ivo", "Sel"]) {
        await world.entity("CHARACTER", name);
      }
      for (const name of ["Gate", "Harbor", "Cellar"]) {
        await world.entity("LOCATION", name);
      }
      for (const name of ["Heist", "Debt", "Storm"]) await plotline(name);
      const game = await work("Lamp oil");
      sceneId = (
        await scene((await part(game.slug, "The gate", 1)).id, "Arrive", {
          povCharacterSlugs: ["mara"],
          characterSlugs: ["ivo"],
          locationSlugs: ["gate", "harbor"],
          plotlineSlugs: ["heist", "debt"],
        })
      ).id;
    });

    const change = (body: object) =>
      world.call("patch", `/storyboard/scenes/${sceneId}`, body);
    const slugs = async () => {
      const { body } = await world
        .call("get", `/storyboard/scenes/${sceneId}`)
        .expect(200);
      const names = (rows: { slug: string }[]) => rows.map(({ slug }) => slug);
      return {
        povs: names(
          body.characters
            .filter((c: { isPov: boolean }) => c.isPov)
            .map((c: { entity: { slug: string } }) => c.entity),
        ),
        others: names(
          body.characters
            .filter((c: { isPov: boolean }) => !c.isPov)
            .map((c: { entity: { slug: string } }) => c.entity),
        ),
        location: body.location?.slug ?? null,
        locations: names(body.locations),
        plotline: body.plotline?.slug ?? null,
        plotlines: names(body.plotlines),
      };
    };
    const START = {
      povs: ["mara"],
      others: ["ivo"],
      location: "gate",
      locations: ["gate", "harbor"],
      plotline: "heist",
      plotlines: ["heist", "debt"],
    };

    it("adds a place and a plotline after the ones the scene has", async () => {
      await change({
        addLocationSlugs: ["cellar", "gate"],
        addPlotlineSlugs: ["storm"],
      }).expect(200);

      expect(await slugs()).toEqual({
        ...START,
        locations: ["gate", "harbor", "cellar"],
        plotlines: ["heist", "debt", "storm"],
      });
    });

    it("makes the next place and plotline the main ones when the main ones are removed", async () => {
      await change({
        removeLocationSlugs: ["gate"],
        removePlotlineSlugs: ["heist"],
      }).expect(200);

      expect(await slugs()).toEqual({
        ...START,
        location: "harbor",
        locations: ["harbor"],
        plotline: "debt",
        plotlines: ["debt"],
      });
    });

    it("makes an added place the main one of a scene without any", async () => {
      await change({ locationSlugs: [] }).expect(200);

      await change({ addLocationSlugs: ["cellar"] }).expect(200);

      expect(await slugs()).toEqual({
        ...START,
        location: "cellar",
        locations: ["cellar"],
      });
    });

    it("removes a point of view character, and undo brings the point of view back", async () => {
      const removed = await change({ removeCharacterSlugs: ["mara"] }).expect(
        200,
      );
      expect(await slugs()).toEqual({ ...START, povs: [] });

      await world.undo(removed).expect(200);

      expect(await slugs()).toEqual(START);
    });

    it("ignores removing what the scene doesn't have", async () => {
      await change({
        removeCharacterSlugs: ["sel"],
        removeLocationSlugs: ["cellar"],
        removePlotlineSlugs: ["storm"],
      }).expect(200);

      expect(await slugs()).toEqual(START);
    });

    it("records nothing when the scene already is as asked", async () => {
      const entries = () =>
        prisma.ledgerEntry.count({ where: { targetId: sceneId } });
      const before = await entries();

      const responses = [
        await change({
          addCharacterSlugs: ["mara", "ivo"],
          addLocationSlugs: ["harbor"],
          addPlotlineSlugs: ["heist"],
        }).expect(200),
        await change({
          removeCharacterSlugs: ["sel"],
          removeLocationSlugs: ["cellar"],
          removePlotlineSlugs: ["storm"],
        }).expect(200),
      ];

      expect(
        responses.map(({ headers }) => headers["loreum-history-entry"]),
      ).toEqual([undefined, undefined]);
      expect(await entries()).toBe(before);
      expect(await slugs()).toEqual(START);
    });

    it("records a change of the cast alone", async () => {
      const added = await change({ addCharacterSlugs: ["sel"] }).expect(200);

      await world.undo(added).expect(200);

      expect(await slugs()).toEqual(START);
    });

    it("takes empty lists of changes beside a whole list as left out", async () => {
      await change({
        characterSlugs: ["sel"],
        addCharacterSlugs: [],
        removeCharacterSlugs: [],
        locationSlug: "harbor",
        addLocationSlugs: [],
        removeLocationSlugs: [],
        plotlineSlugs: ["storm"],
        addPlotlineSlugs: [],
        removePlotlineSlugs: [],
      }).expect(200);

      expect(await slugs()).toMatchObject({
        others: ["sel"],
        location: "harbor",
        plotlines: ["storm"],
      });
    });

    it("keeps both changes when two authors change one scene at once", async () => {
      const responses = await Promise.all([
        change({ addPlotlineSlugs: ["storm"] }),
        change({ removePlotlineSlugs: ["debt"] }),
        change({ addLocationSlugs: ["cellar"] }),
      ]);

      expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
      expect(await slugs()).toEqual({
        ...START,
        locations: ["gate", "harbor", "cellar"],
        plotlines: ["heist", "storm"],
      });
    });

    it.each([
      [
        { addPlotlineSlugs: ["storm"], plotlineSlugs: ["heist"] },
        "Send either plotlineSlugs (replaces the list) or addPlotlineSlugs (adds to it), not both.",
      ],
      [
        { removeLocationSlugs: ["gate"], locationSlug: "harbor" },
        "Send either locationSlug (sets the main one) or removeLocationSlugs (removes from it), not both.",
      ],
      [
        { removeCharacterSlugs: ["ivo"], characterSlugs: ["ivo"] },
        "Send either characterSlugs (replaces the cast) or removeCharacterSlugs (removes from it), not both.",
      ],
      [
        { addPlotlineSlugs: ["storm"], removePlotlineSlugs: ["storm"] },
        'addPlotlineSlugs and removePlotlineSlugs both name "storm".',
      ],
      [
        { addPlotlineSlugs: ["nothing"] },
        'addPlotlineSlugs "nothing" matches no plotline.',
      ],
    ])("refuses %j", async (body, message) => {
      const res = await change(body).expect(400);

      expect(res.body.message).toBe(message);
      expect(await slugs()).toEqual(START);
    });

    it("takes the same changes over MCP", async () => {
      const key = await module
        .get(ApiKeysService)
        .create(world.projectId, world.owner.userId, {
          name: "rw",
          permissions: "READ_WRITE",
        });
      const mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key.key);

      await mcp.run("update_scene", {
        sceneId,
        removeCharacterSlugs: ["ivo"],
        addLocationSlugs: ["cellar"],
        removePlotlineSlugs: ["heist"],
      });

      expect(await slugs()).toEqual({
        ...START,
        others: [],
        locations: ["gate", "harbor", "cellar"],
        plotline: "debt",
        plotlines: ["debt"],
      });
    });
  });
});
