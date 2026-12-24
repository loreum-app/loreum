import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FieldDefinition, HistoryListResponse } from "@loreum/types";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { questWorld, type QuestWorld } from "../test/quest-world";
import type { Member } from "../test/world-members";

const QUEST_FIELD: FieldDefinition = {
  key: "vow",
  label: "Vow",
  type: "entity_ref",
  entityTypeId: "QUEST",
};
const QUEST_TABLE: FieldDefinition = {
  key: "tasks",
  label: "Tasks",
  type: "table",
  columns: [
    { key: "note", label: "Note", type: "text" },
    {
      key: "quest",
      label: "Quest",
      type: "entity_ref",
      entityTypeId: "QUEST",
    },
  ],
};

/** Custom fields and table columns that refer to quests. */
describe("Custom fields that refer to quests (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let player: Member;
  let relay: { id: string; slug: string };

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

  const saveFields = (fieldSchema: FieldDefinition[]) =>
    world.call("put", "/entity-schemas/character", { fieldSchema });

  /** Mira's custom fields as `reader` sees them. */
  async function seenBy(reader: Pick<Member, "cookie" | "csrfToken">) {
    const res = await world.as(reader, "get", "/entities/mira").expect(200);
    return res.body.character.customFields as Record<string, unknown>;
  }

  const setFields = (customFields: Record<string, unknown>) =>
    world.call("patch", "/entities/mira", { character: { customFields } });

  /** The quest is hidden from players until a test shows it. */
  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    player = await world.join("PLAYER", "Tess");
    relay = (
      await world.call("post", "/quests", { name: "The Relay" }).expect(201)
    ).body;
    await world.entity("CHARACTER", "Mira");
    await saveFields([QUEST_FIELD, QUEST_TABLE]).expect(200);
  });

  it("stores a quest given by its slug or its id", async () => {
    await setFields({ vow: "the-relay" }).expect(200);
    expect(await seenBy(world.owner)).toEqual({ vow: relay.id });

    await setFields({ vow: null }).expect(200);
    await setFields({ vow: relay.id }).expect(200);
    expect(await seenBy(world.owner)).toEqual({ vow: relay.id });
  });

  it("stores a quest in a table cell", async () => {
    await setFields({
      tasks: [{ cells: { note: "First", quest: "the-relay" } }],
    }).expect(200);

    expect(await seenBy(world.owner)).toEqual({
      tasks: [
        {
          id: expect.any(String),
          cells: { note: "First", quest: relay.id },
        },
      ],
    });
  });

  it("refuses an entity where the field refers to quests", async () => {
    const res = await setFields({ vow: "mira" }).expect(400);

    expect(res.body.message).toBe(
      'Invalid custom fields: no quest in this world has the id or slug "mira".',
    );
  });

  it("refuses a quest where the field refers to entities", async () => {
    await saveFields([
      { key: "rival", label: "Rival", type: "entity_ref" },
    ]).expect(200);

    const res = await setFields({ rival: "the-relay" }).expect(400);

    expect(res.body.message).toBe(
      'Invalid custom fields: no entity in this world has the id or slug "the-relay".',
    );
  });

  it("shows the value to a player only while the quest is shown to players", async () => {
    await world.call("patch", "", { playersSeeNpcSheets: true }).expect(200);
    await setFields({
      vow: relay.id,
      tasks: [{ cells: { note: "First", quest: relay.id } }],
    }).expect(200);

    expect(await seenBy(player)).toEqual({
      vow: null,
      tasks: [
        { id: expect.any(String), cells: { note: "First", quest: null } },
      ],
    });

    await world
      .call("patch", "/quests/the-relay", { shownToPlayers: true })
      .expect(200);
    expect(await seenBy(player)).toEqual({
      vow: relay.id,
      tasks: [
        { id: expect.any(String), cells: { note: "First", quest: relay.id } },
      ],
    });
  });

  it("keeps the value of a deleted quest, so undoing the delete restores the reference", async () => {
    await setFields({ vow: relay.id }).expect(200);

    const deleted = await world.call("delete", "/quests/the-relay").expect(204);
    // Another field can still be saved while the reference leads nowhere.
    await world.call("patch", "/entities/mira", { summary: "A keeper." });
    expect(await seenBy(world.owner)).toEqual({ vow: relay.id });

    await world.undo(deleted).expect(200);
    expect(
      (await world.call("get", "/quests/the-relay").expect(200)).body.id,
    ).toBe(relay.id);
    expect(await seenBy(world.owner)).toEqual({ vow: relay.id });
  });

  /** What Mira's latest history entry changed. */
  async function latestChange() {
    const mira = await prisma.entity.findFirstOrThrow({
      where: { slug: "mira" },
    });
    const res = await world
      .call("get", `/history?targetModel=Entity&targetId=${mira.id}&limit=1`)
      .expect(200);
    return (res.body as HistoryListResponse).entries[0]!.changes;
  }

  it("names the quest in the change history, and says when it was deleted", async () => {
    await setFields({ vow: relay.id }).expect(200);
    expect(await latestChange()).toEqual([
      {
        kind: "value",
        field: "customFields.vow",
        label: "Vow",
        summary: "Set vow to The Relay",
        before: null,
        after: "The Relay",
      },
    ]);

    await world.call("delete", "/quests/the-relay").expect(204);
    expect(await latestChange()).toEqual([
      {
        kind: "value",
        field: "customFields.vow",
        label: "Vow",
        summary: "Set vow to a deleted quest",
        before: null,
        after: "a deleted quest",
      },
    ]);
  });

  it("names the quest to an AI client", async () => {
    await setFields({ vow: relay.id }).expect(200);
    const { key } = await module
      .get(ApiKeysService)
      .create(world.projectId, world.owner.userId, {
        name: "ai",
        permissions: "READ_ONLY",
      });
    const ai = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);

    const res = await ai.call("get_entity", { entitySlug: "mira" });

    expect(res.ok, res.text).toBe(true);
    expect(res.text).toContain("The Relay");
  });

  it("refuses a formula that reads a field of a quest", async () => {
    const res = await saveFields([
      QUEST_FIELD,
      {
        key: "worth",
        label: "Worth",
        type: "calculated",
        formula: "vow.level",
      },
    ]).expect(400);

    expect(res.body.message).toBe(
      "The formula for Worth can't be saved: Unknown field: vow.level.",
    );
  });

  it("refuses the field in a story world, which has no quests", async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module, "STORY");

    const field = await saveFields([QUEST_FIELD]).expect(400);
    const column = await saveFields([QUEST_TABLE]).expect(400);

    expect([field.body.message, column.body.message]).toEqual([
      'Field "vow" refers to quests, which this world doesn\'t have.',
      'Column "quest" of table "tasks" refers to quests, which this world doesn\'t have.',
    ]);
  });

  it("keeps a field that refers to quests when the world becomes a story", async () => {
    await world.call("patch", "", { kind: "STORY" }).expect(200);

    await saveFields([{ ...QUEST_FIELD, label: "Oath" }]).expect(200);
  });
});
