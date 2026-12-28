import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  FieldDefinition,
  PlayerQuest,
  Quest,
  QuestImportResult,
} from "@loreum/types";
import { lockRecord } from "../audit/record-snapshot";
import { PrismaService } from "../prisma/prisma.service";
import { FIFTH_EDITION_CAMPAIGN_WITHOUT_QUESTS } from "../templates/fifth-edition-campaign";
import { TemplatesService } from "../templates/templates.service";
import { queriesOfWrite } from "../test/count-queries";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { recordsLinkingTo } from "../test/records-linking-to";
import { WorldAccessService } from "../world-access/world-access.service";

const NOTHING = {
  images: 0,
  tags: [],
  relationships: [],
  otherNames: [],
  statusChanges: [],
  listedIn: [],
  comments: 0,
  fields: [],
};

/** Moving the 5e template's old Quests records to the Quests page. */
describe("Moving old quest records to quests (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let types: Record<string, string>;
  let mira: { id: string; slug: string };
  let harbor: { id: string; slug: string };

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

  /** A world set up by the template before 0.14, with Mira and the harbor. */
  async function setUpWorld() {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    const viewer = await module
      .get(WorldAccessService)
      .resolveById(world.projectId, { userId: world.owner.userId }, "owner");
    await module
      .get(TemplatesService)
      .apply(viewer, FIFTH_EDITION_CAMPAIGN_WITHOUT_QUESTS, {
        type: "user",
        id: world.owner.userId,
      });
    const rows = await prisma.itemType.findMany({
      where: { projectId: world.projectId },
    });
    types = Object.fromEntries(rows.map((type) => [type.slug, type.id]));
    mira = await world.entity("CHARACTER", "Mira");
    harbor = await world.entity("LOCATION", "Harbor");
  }

  beforeEach(setUpWorld);

  const record = (
    type: string,
    name: string,
    fields: Record<string, unknown> = {},
    extra: object = {},
  ) =>
    world.entity("ITEM", name, {
      item: { itemTypeId: types[type], fields },
      ...extra,
    });

  async function importQuests(body: object = {}) {
    const res = await world.call("post", "/quests/import", body).expect(200);
    return { res, result: res.body as QuestImportResult };
  }

  async function quest(slug: string): Promise<Quest> {
    return (await world.call("get", `/quests/${slug}`).expect(200)).body;
  }

  /** Everything the move reads or writes, for comparing before and after. */
  async function worldState() {
    const where = { projectId: world.projectId };
    const byId = { orderBy: { id: "asc" as const } };
    return {
      types: await prisma.itemType.findMany({
        where,
        ...byId,
        omit: { updatedAt: true },
      }),
      entities: await prisma.entity.findMany({
        where,
        ...byId,
        omit: { updatedAt: true },
        include: {
          character: true,
          item: true,
          names: true,
          entityTags: true,
          sourceRelationships: true,
          timelineEventEntities: true,
        },
      }),
      schemas: await prisma.entityFieldSchema.findMany({
        where,
        orderBy: { entityType: "asc" },
        omit: { updatedAt: true },
      }),
      events: await prisma.timelineEvent.findMany({ where, ...byId }),
      quests: await prisma.quest.findMany({ where, ...byId }),
    };
  }

  it("makes a quest of each record, with its details, and deletes the old type", async () => {
    await record(
      "quests",
      "The Quiet Relay",
      {
        status: "Active",
        quest_giver: mira.id,
        location: harbor.id,
        reward: "500 gold",
        recommended_level: "3-5",
      },
      {
        summary: "The relay is silent.",
        description: "Find out why.",
        secrets: "Mira cut the line.",
        notes: "Run it at night.",
      },
    );

    const { result } = await importQuests();

    expect(result).toEqual({
      dryRun: false,
      type: { name: "Quests", slug: "quests" },
      quests: [
        {
          entityId: expect.any(String),
          name: "The Quiet Relay",
          questSlug: "the-quiet-relay",
          status: "ACTIVE",
          shownToPlayers: true,
          leftBehind: NOTHING,
        },
      ],
      fields: ["Sessions: Quest"],
      changedRecords: 0,
      lostReferences: [],
      brokenFormulas: [],
    });
    expect(await quest("the-quiet-relay")).toMatchObject({
      name: "The Quiet Relay",
      summary: "The relay is silent.\n\nFind out why.",
      notes: "Mira cut the line.\n\nRun it at night.",
      status: "ACTIVE",
      giver: { id: mira.id },
      location: { id: harbor.id },
      reward: "500 gold",
      recommendedLevel: "3-5",
      shownToPlayers: true,
    });
    await world.call("get", "/entity-types/quests").expect(404);
    await world.call("get", "/entities/the-quiet-relay").expect(404);
  });

  it("moves the words of secret sections to the quest's notes, which players don't see", async () => {
    const moved = await record(
      "quests",
      "Relay",
      {},
      {
        description:
          "Find out why.\n\n<!-- loreum:section relaysecret0000000000000 -->",
      },
    );
    await prisma.textSection.create({
      data: {
        id: "relaysecret0000000000000",
        projectId: world.projectId,
        entityId: moved.id,
        field: "description",
        body: "Mira cut the line.",
      },
    });

    const { res } = await importQuests();
    const relay = await quest("relay");
    await world.undo(res).expect(200);

    expect([relay.summary, relay.notes]).toEqual([
      "Find out why.",
      "Mira cut the line.",
    ]);
    expect(
      await prisma.textSection.findMany({
        select: { entityId: true, body: true },
      }),
    ).toEqual([{ entityId: moved.id, body: "Mira cut the line." }]);
  });

  it.each([
    ["Rumored", "PLANNED"],
    ["Active", "ACTIVE"],
    ["Completed", "COMPLETED"],
    ["Failed", "FAILED"],
    ["Abandoned", "ABANDONED"],
  ])("reads the status %s as %s", async (from, to) => {
    await record("quests", "Relay", { status: from });

    await importQuests();

    expect((await quest("relay")).status).toBe(to);
  });

  it("shows moved quests to players, except the ones that were secret", async () => {
    await record("quests", "Known");
    await record("quests", "Unknown", {}, { secret: true });
    const player = await world.join("PLAYER", "Tess");

    await importQuests();

    const seen = await world.as(player, "get", "/quests").expect(200);
    expect((seen.body as PlayerQuest[]).map((q) => q.name)).toEqual(["Known"]);
  });

  it("points sessions that named a record at its quest", async () => {
    await record("quests", "Relay");
    await record("sessions", "Session one", { quest: "relay" });

    const { result } = await importQuests();

    const relay = await quest("relay");
    const session = await world
      .call("get", "/entities/session-one")
      .expect(200);
    expect(session.body.item.fields).toEqual({ quest: relay.id });
    expect(result.changedRecords).toBe(1);
    // The field takes quests from now on.
    await world.call("post", "/quests", { name: "Storm" }).expect(201);
    await world
      .call("patch", "/entities/session-one", {
        item: { fields: { quest: "storm" } },
      })
      .expect(200);
  });

  it("points table cells of other types at the quests", async () => {
    await record("quests", "Relay");
    await world
      .call("put", "/entity-schemas/character", {
        fieldSchema: [
          {
            key: "vows",
            label: "Vows",
            type: "table",
            columns: [
              {
                key: "quest",
                label: "Quest",
                type: "entity_ref",
                entityTypeId: types.quests,
              },
            ],
          },
        ],
      })
      .expect(200);
    await world
      .call("patch", "/entities/mira", {
        character: {
          customFields: { vows: [{ cells: { quest: "relay" } }] },
        },
      })
      .expect(200);

    const { result } = await importQuests();

    const relay = await quest("relay");
    const read = await world.call("get", "/entities/mira").expect(200);
    expect(read.body.character.customFields).toEqual({
      vows: [{ id: expect.any(String), cells: { quest: relay.id } }],
    });
    expect(result.fields).toEqual([
      "Characters: Vows, Quest",
      "Sessions: Quest",
    ]);
  });

  it("rewrites links to the moved records and keeps the text they show", async () => {
    await record(
      "quests",
      "The Quiet Relay",
      {},
      {
        description: "Comes before [[Quests:Storm]].",
        names: [{ name: "Dead Air" }],
      },
    );
    await record("quests", "Storm");
    const event = await world
      .call("post", "/timeline", {
        name: "Landing",
        date: "1200",
        description:
          "[[The Quiet Relay]], [[Quests:The Quiet Relay]], [[Quests:the quiet relay|the job]], [[Dead Air]], [[Mira]].",
      })
      .expect(201);

    await importQuests();

    const read = await prisma.timelineEvent.findUniqueOrThrow({
      where: { id: event.body.id as string },
    });
    expect(read.description).toBe(
      "[[The Quiet Relay]], [[Quest:The Quiet Relay]], [[Quest:the quiet relay|the job]], [[The Quiet Relay|Dead Air]], [[Mira]].",
    );
    expect((await quest("the-quiet-relay")).summary).toBe(
      "Comes before [[Quest:Storm]].",
    );
    const targets = ["The Quiet Relay", "Quest:The Quiet Relay", "Quest:Storm"];
    for (const target of targets) {
      const resolved = await world
        .call("get", `/references/resolve?target=${encodeURIComponent(target)}`)
        .expect(200);
      expect(resolved.body[target]).toMatchObject({
        status: "resolved",
        target: { model: "Quest" },
      });
    }
  });

  it("leaves a link by a secret other name as written, so it doesn't tell readers whose name it is", async () => {
    await record(
      "quests",
      "The Quiet Relay",
      {},
      { names: [{ name: "Dead Air", secret: true }] },
    );
    await world
      .call("patch", "/entities/mira", { summary: "Heard [[Dead Air]]." })
      .expect(200);

    const { result } = await importQuests();

    const read = await world.call("get", "/entities/mira").expect(200);
    expect(read.body.summary).toBe("Heard [[Dead Air]].");
    expect(result.changedRecords).toBe(0);
  });

  /** A record with one of everything a quest has no place for. */
  async function recordWithEverything() {
    const fields = FIFTH_EDITION_CAMPAIGN_WITHOUT_QUESTS.customTypes
      .find((type) => type.key === "quests")!
      .fields.map(({ refersTo, ...field }) => ({
        ...field,
        ...(refersTo && { entityTypeId: refersTo as string }),
        ...(field.key === "status" && {
          options: [...field.options!, "On hold"],
        }),
      })) as FieldDefinition[];
    await world
      .call("patch", "/entity-types/quests", {
        fieldSchema: [
          ...fields,
          { key: "patron_god", label: "Patron god", type: "text" },
        ],
      })
      .expect(200);
    const relay = await record(
      "quests",
      "Relay",
      { status: "On hold", patron_god: "Umberlee" },
      { tags: ["Main quest"], names: [{ name: "Dead Air" }] },
    );
    await world
      .call("post", "/relationships", {
        sourceEntitySlug: mira.slug,
        targetEntitySlug: relay.slug,
        label: "Offers",
        targetLabel: "Offered by",
      })
      .expect(201);
    await world
      .call("post", "/timeline", {
        name: "Landing",
        date: "1200",
        entitySlugs: [relay.slug],
      })
      .expect(201);
    await prisma.comment.create({
      data: {
        projectId: world.projectId,
        targetModel: "Entity",
        targetId: relay.id,
        body: "Too long?",
      },
    });
    return relay;
  }

  it("reports in a dry run what would move and what can't, and changes nothing", async () => {
    const relay = await recordWithEverything();
    const before = await worldState();
    const entries = await prisma.ledgerEntry.count();

    const { result } = await importQuests({ dryRun: true });

    expect(result).toEqual({
      dryRun: true,
      type: { name: "Quests", slug: "quests" },
      quests: [
        {
          entityId: relay.id,
          name: "Relay",
          questSlug: null,
          status: "PLANNED",
          shownToPlayers: true,
          leftBehind: {
            images: 0,
            tags: ["Main quest"],
            relationships: ["Offered by: Mira"],
            otherNames: ["Dead Air"],
            statusChanges: [],
            listedIn: [{ kind: "event", name: "Landing" }],
            comments: 1,
            fields: [
              { label: "Status", value: "On hold" },
              { label: "Patron god", value: "Umberlee" },
            ],
          },
        },
      ],
      fields: ["Sessions: Quest"],
      changedRecords: 0,
      lostReferences: [],
      brokenFormulas: [],
    });
    expect(await worldState()).toEqual(before);
    expect(await prisma.ledgerEntry.count()).toBe(entries);
  });

  it("reports references and formulas that can't follow a record to its quest", async () => {
    await record("quests", "Relay");
    await world
      .call("put", "/entity-schemas/character", {
        fieldSchema: [
          { key: "obsession", label: "Obsession", type: "entity_ref" },
          {
            key: "vow",
            label: "Vow",
            type: "entity_ref",
            entityTypeId: types.quests,
          },
          {
            key: "prize",
            label: "Prize",
            type: "calculated",
            formula: "vow.reward",
          },
        ],
      })
      .expect(200);
    await world
      .call("patch", "/entities/mira", {
        character: { customFields: { obsession: "relay" } },
      })
      .expect(200);

    const { result } = await importQuests({ dryRun: true });

    expect(result).toMatchObject({
      lostReferences: ["Mira: Obsession"],
      brokenFormulas: ["Characters: Prize"],
    });
  });

  it("restores every record, field, and link with one undo", async () => {
    await recordWithEverything();
    await record("quests", "Storm", {}, { description: "After [[Relay]]." });
    await record("sessions", "Session one", { quest: "relay" });
    await world
      .call("patch", "/entities/mira", { summary: "Gave [[Quests:Relay]]." })
      .expect(200);
    const before = await worldState();

    const { res } = await importQuests();
    expect((await worldState()).quests).toHaveLength(2);
    await world.undo(res).expect(200);

    expect(await worldState()).toEqual(before);
  });

  it("sends as many queries for twelve linking texts of each kind as for two, and so does its undo", async () => {
    const queries: { move: number; undo: number }[] = [];
    for (const count of [2, 12]) {
      await setUpWorld();
      await record("quests", "Storm");
      await recordsLinkingTo(prisma, world.projectId, "Quests:Storm", count);
      let moved!: Awaited<ReturnType<typeof importQuests>>;
      queries.push({
        move: await queriesOfWrite(async () => {
          moved = await importQuests();
        }),
        undo: await queriesOfWrite(() => world.undo(moved.res).expect(200)),
      });
      expect(await prisma.scene.findFirst()).toMatchObject({
        description: expect.stringContaining("[[Quests:Storm]]") as string,
      });
    }

    expect(queries[1]).toEqual(queries[0]);
  }, 120_000);

  it("recognises the type after the author renamed it", async () => {
    await record("quests", "Relay");
    await world
      .call("patch", "/entity-types/quests", { name: "Jobs" })
      .expect(200);

    const { result } = await importQuests();

    expect(result.type).toEqual({ name: "Jobs", slug: "jobs" });
    expect((await quest("relay")).name).toBe("Relay");
  });

  it("points fields at quests and deletes the type when it has no records left", async () => {
    const before = await worldState();
    const report = {
      type: { name: "Quests", slug: "quests" },
      quests: [],
      fields: ["Sessions: Quest"],
      changedRecords: 0,
      lostReferences: [],
      brokenFormulas: [],
    };

    const preview = await importQuests({ dryRun: true });
    expect(preview.result).toEqual({ dryRun: true, ...report });
    const { res, result } = await importQuests();
    expect(result).toEqual({ dryRun: false, ...report });

    const after = await worldState();
    expect(after.types.map((type) => type.slug)).not.toContain("quests");
    const sessions = after.types.find((type) => type.slug === "sessions")!;
    expect(
      (sessions.fieldSchema as unknown as FieldDefinition[]).find(
        (field) => field.key === "quest",
      ),
    ).toMatchObject({ type: "entity_ref", entityTypeId: "QUEST" });
    await world.undo(res).expect(200);
    expect(await worldState()).toEqual(before);
  });

  describe("while someone else is writing", () => {
    it("moves an edit of a record that is saved during the move", async () => {
      const relay = await record("quests", "Relay");
      const editing = await heldTransaction(prisma, async (tx) => {
        await lockRecord(tx, {
          projectId: world.projectId,
          model: "Entity",
          targetId: relay.id,
        });
        await tx.entity.update({
          where: { id: relay.id },
          data: { summary: "The relay is silent." },
        });
      });

      const moving = importQuests();
      await sessionsWait(prisma);
      await editing.commit();
      await moving;

      expect((await quest("relay")).summary).toBe("The relay is silent.");
    });

    it("moves a record that is created during the move", async () => {
      await record("quests", "Relay");
      const creating = await heldTransaction(prisma, (tx) =>
        tx.entity.create({
          data: {
            projectId: world.projectId,
            type: "ITEM",
            name: "Storm",
            slug: "storm",
            item: { create: { itemTypeId: types.quests! } },
          },
        }),
      );

      const moving = importQuests();
      await sessionsWait(prisma);
      await creating.commit();
      const { result } = await moving;

      expect(result.quests.map((item) => item.name)).toEqual([
        "Relay",
        "Storm",
      ]);
      expect((await quest("storm")).name).toBe("Storm");
      expect(await prisma.entity.count({ where: { type: "ITEM" } })).toBe(0);
    });
  });

  it("leaves a type alone that is only called Quests", async () => {
    await world.call("delete", "/entity-types/quests").expect(204);
    await world
      .call("post", "/entity-types", {
        name: "Quests",
        fieldSchema: [{ key: "boss", label: "Boss", type: "text" }],
      })
      .expect(201);

    const { result } = await importQuests({ dryRun: true });
    expect(result).toEqual({
      dryRun: true,
      type: null,
      quests: [],
      fields: [],
      changedRecords: 0,
      lostReferences: [],
      brokenFormulas: [],
    });

    const real = await world.call("post", "/quests/import").expect(409);
    expect(real.body.message).toBe(
      "This world has no old Quests type to move.",
    );
  });

  it("refuses while the world is a story, which can't have quests", async () => {
    await record("quests", "Relay");
    await world.call("patch", "", { kind: "STORY" }).expect(200);

    for (const dryRun of [true, false]) {
      await world.call("post", "/quests/import", { dryRun }).expect(400);
    }

    await world.call("get", "/entities/relay").expect(200);
  });

  it("refuses a player and leaves the records as they were", async () => {
    await record("quests", "Relay");
    const player = await world.join("PLAYER", "Tess");

    await world
      .as(player, "post", "/quests/import", { dryRun: true })
      .expect(403);
    await world.as(player, "post", "/quests/import").expect(403);

    await world.call("get", "/entities/relay").expect(200);
  });
});
