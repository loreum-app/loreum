import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { WorldKind } from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import {
  worldMembersFixture,
  type Member,
  type Session,
} from "../test/world-members";

/** The figures of a world's Dashboard. */
describe("GET /v1/projects/:slug/summary (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let fixture: ReturnType<typeof worldMembersFixture>;
  let owner: Session;
  let projectId: string;
  const slug = "saltmere";

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.BILLING_ENABLED = "false";
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
    fixture = worldMembersFixture(app, prisma, module);
  });

  afterAll(async () => {
    delete process.env.COLLABORATION_ENABLED;
    delete process.env.QUESTS_ENABLED;
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    owner = await fixture.signIn("Dana");
    ({ id: projectId } = await prisma.project.create({
      data: {
        ownerId: owner.userId,
        name: "Saltmere",
        slug,
        kind: "VIDEO_GAME",
      },
    }));
  });

  const summaryFor = async (who: Session) =>
    (await fixture.as(who, "get", `/v1/projects/${slug}/summary`).expect(200))
      .body;

  const setWorld = (data: {
    playersSeeStoryboard?: boolean;
    publicUntilDate?: string;
    kind?: WorldKind;
  }) => prisma.project.update({ where: { id: projectId }, data });

  let records = 0;
  const nextSlug = () => `record-${++records}`;

  const addType = (
    name: string,
    look: { icon?: string; color?: string } = {},
  ) =>
    prisma.itemType.create({
      data: { projectId, name, slug: name.toLowerCase(), ...look },
    });

  const addItem = (itemTypeId: string | null, secret = false) =>
    prisma.entity.create({
      data: {
        projectId,
        type: "ITEM",
        name: "Item",
        slug: nextSlug(),
        secret,
        item: { create: { itemTypeId } },
      },
    });

  const addCharacter = (description: string | null) =>
    prisma.entity.create({
      data: {
        projectId,
        type: "CHARACTER",
        name: "Character",
        slug: nextSlug(),
        description,
        character: { create: {} },
      },
    });

  const addPlace = (secret: boolean) =>
    prisma.entity.create({
      data: {
        projectId,
        type: "LOCATION",
        name: "Place",
        slug: nextSlug(),
        secret,
        location: { create: {} },
      },
    });

  const addMap = (locationId: string | null) =>
    prisma.map.create({
      data: {
        projectId,
        name: "Map",
        slug: nextSlug(),
        width: 10,
        height: 10,
        locationId,
      },
    });

  type SceneSeed = {
    wordCount: number;
    draftStatus?: "outline" | "drafting" | "revising" | "final";
    timelineEventId?: string;
  };
  const addWork = (scenes: SceneSeed[], publishManuscript = false) =>
    prisma.work.create({
      data: {
        projectId,
        title: "Work",
        slug: nextSlug(),
        chronologicalOrder: 1,
        releaseOrder: 1,
        publishManuscript,
        chapters: {
          create: {
            title: "Chapter",
            sequenceNumber: 1,
            scenes: {
              create: scenes.map((scene, index) => ({
                sequenceNumber: index + 1,
                ...scene,
              })),
            },
          },
        },
      },
    });

  it("reports zeros for an empty world", async () => {
    const { counts, writing, attention } = await summaryFor(owner);

    expect({ counts, writing, attention }).toEqual({
      counts: {
        entities: {},
        entityTypes: [],
        untypedItems: 0,
        relationships: 0,
        loreArticles: 0,
        timelineEvents: 0,
        eras: 0,
        plotlines: 0,
        works: 0,
        tags: 0,
        quests: 0,
        maps: 0,
      },
      writing: {
        words: 0,
        scenes: 0,
        scenesByDraftStatus: { outline: 0, drafting: 0, revising: 0, final: 0 },
      },
      attention: { charactersWithoutDescription: 0, questsWithoutGiver: 0 },
    });
  });

  it("counts an author's items by custom type, secret ones and empty types included", async () => {
    const weapon = await addType("Weapon", { icon: "sword", color: "#aa0000" });
    const relic = await addType("Relic");
    await addItem(weapon.id);
    await addItem(weapon.id, true);
    await addItem(null);
    await addMap(null);

    const { counts } = await summaryFor(owner);

    expect(counts).toMatchObject({
      entities: { ITEM: 3 },
      entityTypes: [
        {
          id: relic.id,
          slug: "relic",
          name: "Relic",
          icon: null,
          color: null,
          count: 0,
        },
        {
          id: weapon.id,
          slug: "weapon",
          name: "Weapon",
          icon: "sword",
          color: "#aa0000",
          count: 2,
        },
      ],
      untypedItems: 1,
      maps: 1,
    });
  });

  it("adds up an author's stored word counts and scenes in every work", async () => {
    await addWork([
      { wordCount: 1200, draftStatus: "final" },
      { wordCount: 300, draftStatus: "drafting" },
    ]);
    await addWork([
      { wordCount: 0 },
      { wordCount: 50, draftStatus: "drafting" },
    ]);

    const { writing } = await summaryFor(owner);

    expect(writing).toEqual({
      words: 1550,
      scenes: 4,
      scenesByDraftStatus: { outline: 1, drafting: 2, revising: 0, final: 1 },
    });
  });

  it("counts characters with no description and quests with no giver", async () => {
    const giver = await addCharacter("A retired sailor.");
    await addCharacter(null);
    await addCharacter("");
    await addPlace(false);
    await prisma.quest.createMany({
      data: [
        { projectId, name: "Given", slug: "given", giverId: giver.id },
        { projectId, name: "Found", slug: "found" },
      ],
    });

    const { attention } = await summaryFor(owner);

    expect(attention).toEqual({
      charactersWithoutDescription: 2,
      questsWithoutGiver: 1,
    });
  });

  it("asks for no quest givers in a story, which has no quests", async () => {
    await prisma.quest.create({
      data: { projectId, name: "Found", slug: "found" },
    });
    await setWorld({ kind: "STORY" });

    const { attention } = await summaryFor(owner);

    expect(attention.questsWithoutGiver).toBe(0);
  });

  it("counts nothing from another world", async () => {
    const other = await prisma.project.create({
      data: { ownerId: owner.userId, name: "Other", slug: "other" },
    });
    const here = projectId;
    projectId = other.id;
    await addItem((await addType("Weapon")).id);
    await addItem(null);
    await addMap(null);
    await addCharacter(null);
    await addWork([{ wordCount: 10 }]);
    projectId = here;

    const { counts, writing, attention } = await summaryFor(owner);

    expect(counts).toMatchObject({
      entities: {},
      entityTypes: [],
      untypedItems: 0,
      maps: 0,
    });
    expect(writing).toMatchObject({ words: 0, scenes: 0 });
    expect(attention.charactersWithoutDescription).toBe(0);
  });

  describe("for a player", () => {
    let player: Member;

    beforeEach(async () => {
      player = await fixture.join(owner, slug, "PLAYER", "Mira");
    });

    it("leaves out secret items, types that only hidden items have, and maps of secret places", async () => {
      const weapon = await addType("Weapon");
      const relic = await addType("Relic");
      await addType("Unused");
      await addItem(weapon.id);
      await addItem(weapon.id, true);
      await addItem(relic.id, true);
      await addItem(null, true);
      await addMap((await addPlace(false)).id);
      await addMap((await addPlace(true)).id);

      const { counts } = await summaryFor(player);

      expect(counts).toMatchObject({
        entities: { ITEM: 1, LOCATION: 1 },
        entityTypes: [{ slug: "weapon", count: 1 }],
        untypedItems: 0,
        maps: 1,
      });
      expect(counts.entityTypes).toHaveLength(1);
    });

    it("has neither writing nor attention figures while the storyboard is closed", async () => {
      await addWork([{ wordCount: 1200 }], true);
      await addCharacter(null);

      const summary = await summaryFor(player);

      expect(summary).not.toHaveProperty("writing");
      expect(summary).not.toHaveProperty("attention");
    });

    it("counts the scenes before the story cutoff and only published words while the storyboard is open", async () => {
      const event = (name: string, date: string) =>
        prisma.timelineEvent.create({
          data: { projectId, name, date, sortOrder: 1 },
        });
      const early = await event("Early", "1000-01-01");
      const late = await event("Late", "1800-01-01");
      await addWork(
        [
          { wordCount: 100, timelineEventId: early.id, draftStatus: "final" },
          { wordCount: 7000, timelineEventId: late.id },
        ],
        true,
      );
      await addWork([{ wordCount: 500, timelineEventId: early.id }]);
      await setWorld({
        playersSeeStoryboard: true,
        publicUntilDate: "1500-01-01",
      });

      const summary = await summaryFor(player);

      expect(summary.writing).toEqual({ words: 100, scenes: 2 });
      expect(summary).not.toHaveProperty("attention");
    });

    it("gives an author who views the world as the player the player's figures", async () => {
      await addItem((await addType("Relic")).id, true);
      await addWork([{ wordCount: 1200 }]);

      const summary = (
        await fixture
          .as(owner, "get", `/v1/projects/${slug}/summary`)
          .set("Loreum-View-As", player.memberId)
          .expect(200)
      ).body;

      expect(summary).toEqual(await summaryFor(player));
    });
  });
});
