import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type {
  EntityHub,
  HistoryListResponse,
  TreeLayout,
  TreePlace,
} from "@loreum/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { questWorld, type QuestWorld } from "../test/quest-world";
import { loadRequirements, requirementOf } from "./tree-requirements";
import type { Session } from "../test/world-members";

type Who = Pick<Session, "cookie" | "csrfToken">;

/*
 * Fireball is in the first row. Super Fireball needs it and is in the second,
 * with Fast and Fun beside it. Duper is in the third. Each row is 228 after
 * the one before.
 */
describe("Level lines across a skill tree (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  let ids: Record<string, string>;
  let spells: string;

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  const spell = async (name: string, more: object = {}) => {
    const created = await world.entity("ITEM", name, {
      item: { itemTypeId: spells },
      ...more,
    });
    ids[name] = created.id;
    return created;
  };
  const needs = (source: string, target: string, more: object = {}) =>
    world
      .call("post", "/relationships", {
        sourceEntitySlug: source.toLowerCase(),
        targetEntitySlug: target.toLowerCase(),
        label: "Needs",
        targetLabel: "Needed by",
        meaning: "needs",
        ...more,
      })
      .expect(201);

  beforeEach(async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    const type = await world
      .call("post", "/entity-types", {
        name: "Spells",
        fieldSchema: [{ key: "school", label: "School", type: "entity_ref" }],
      })
      .expect(201);
    spells = type.body.id;
    ids = {};
    for (const name of ["Fireball", "Super", "Fast", "Fun", "Duper"]) {
      await spell(name);
    }
    await needs("Super", "Fireball");
    await needs("Fast", "Super");
    await needs("Fun", "Super");
    await needs("Duper", "Super");
  });

  const at = (name: string, side: number, forward: number): TreePlace => ({
    entityId: ids[name]!,
    forward,
    side,
  });
  const shown = () => [
    at("Fireball", 0, 0),
    at("Super", 0, 228),
    at("Fast", -228, 228),
    at("Fun", 228, 228),
    at("Duper", 0, 456),
  ];
  const view = { type: "spells", link: null };
  const add = (
    level: number | string,
    forward: number,
    more: object = {},
    who: Who = world.owner,
  ) =>
    world.as(who, "post", "/relationships/tree/levels", {
      ...view,
      ...(typeof level === "number" ? { level } : { name: level }),
      forward,
      others: shown(),
      ...more,
    });
  const update = (id: string, change: object, who: Who = world.owner) =>
    world.as(who, "patch", `/relationships/tree/levels/${id}`, {
      ...view,
      ...change,
    });
  const remove = (id: string, who: Who = world.owner) =>
    world.as(who, "delete", `/relationships/tree/levels/${id}?type=spells`);
  const move = (moved: TreePlace[], more: object = {}) =>
    world.call("put", "/relationships/tree/places", {
      ...view,
      moved,
      others: shown(),
      ...more,
    });
  const layout = async (who: Who = world.owner, query = "type=spells") =>
    (await world.as(who, "get", `/relationships/tree?${query}`).expect(200))
      .body as TreeLayout;
  const lines = ({ levels }: TreeLayout) =>
    levels.map(({ level, name, forward }) => `${level ?? name} at ${forward}`);
  /** What each card needs, by name. MCP leaves out what is null. */
  const required = ({ requirements }: TreeLayout) =>
    Object.fromEntries(
      requirements.map(({ entityId, level, name }) => [
        Object.keys(ids).find((key) => ids[key] === entityId) ?? entityId,
        [level, name].filter((part) => part != null).join(" and "),
      ]),
    );
  const past10 = { Super: "10", Fast: "10", Fun: "10", Duper: "10" };

  it("asks for level 10 of Super Fireball and everything after it, and for 20 past a second line", async () => {
    const drawn = await add(10, 186).expect(200);
    expect(required(drawn.body)).toEqual(past10);
    // Every card has a place now.
    expect(drawn.body.places).toHaveLength(5);

    await add(20, 414).expect(200);
    const saved = await layout();
    expect(lines(saved)).toEqual(["10 at 186", "20 at 414"]);
    expect(required(saved)).toEqual({ ...past10, Duper: "20" });
  });

  it("changes what a card needs when it moves across the line, or the line across it", async () => {
    const drawn = await add(10, 186).expect(200);
    const moved = await move([at("Fireball", 0, 300)]).expect(200);
    expect(required(moved.body)).toEqual({ ...past10, Fireball: "10" });
    await world.undo(moved).expect(200);
    expect(required(await layout())).toEqual(past10);

    const [line] = drawn.body.levels;
    const further = await update(line.id, { forward: 414 }).expect(200);
    expect(required(further.body)).toEqual({ Duper: "10" });
    await world.undo(further).expect(200);
    expect(required(await layout())).toEqual(past10);
  });

  it("asks as much of a card before the line as of what it needs", async () => {
    await spell("Spark");
    await needs("Spark", "Duper");
    const drawn = await add(10, 414, {
      others: [...shown(), at("Spark", 400, 0)],
    }).expect(200);
    expect(required(drawn.body)).toEqual({ Duper: "10", Spark: "10" });
    const { body } = await world.call("get", "/entities/spark").expect(200);
    expect((body as EntityHub).requirement).toEqual({ level: 10, name: null });
  });

  it("says on a record's page what it needs, by the strictest of its trees", async () => {
    const requirementOf = async (slug: string) =>
      (
        (await world.call("get", `/entities/${slug}`).expect(200))
          .body as EntityHub
      ).requirement;
    expect(await requirementOf("super")).toBeNull();
    await add(10, 186).expect(200);
    await add("Bronze Age", 186, { type: null }).expect(200);
    await add(4, 100, { type: null }).expect(200);
    await add(12, 414, { type: null }).expect(200);
    expect([
      await requirementOf("fireball"),
      await requirementOf("super"),
      await requirementOf("duper"),
    ]).toEqual([
      null,
      { level: 10, name: "Bronze Age" },
      { level: 12, name: "Bronze Age" },
    ]);
  });

  it("stops counting a card that left the tree", async () => {
    await spell("Loose");
    await add(10, 186, {
      others: [...shown(), at("Loose", 400, 228)],
    }).expect(200);
    expect(required(await layout())).toEqual({ ...past10, Loose: "10" });
    await prisma.item.update({
      where: { entityId: ids.Loose },
      data: { itemTypeId: null },
    });
    expect(required(await layout())).toEqual(past10);
  });

  it("refuses lines whose levels don't rise, and texts that aren't a level or a name", async () => {
    const drawn = await add(10, 186).expect(200);
    const [line] = drawn.body.levels;
    const messages = [
      await add(5, 414),
      await add(20, 100),
      await add(10, 414),
      await add(20, 186),
      await add("   ", 414),
      await add(20, 414, { name: "Bronze Age" }),
      await update(line.id, { level: null, name: null }),
    ].map(({ status, body }) => [status, body.message]);
    expect(messages).toEqual([
      [400, "Level 5 has to come before level 10."],
      [400, "Level 10 has to come before level 20."],
      [400, "The tree already has level 10."],
      [400, "There is already a line there."],
      [400, "Send a level or a name."],
      [400, "Send a level or a name."],
      // Nothing to change.
      [200, undefined],
    ]);
    for (const level of [0, -1, 2.5, 1_000_001]) {
      await add(level, 414).expect(400);
    }
    await add("x".repeat(61), 414).expect(400);
    await add(20, 414, { others: undefined }).expect(400);
    await update("nothing", { forward: 1 }).expect(404);
    await remove("nothing").expect(404);
    expect(lines(await layout())).toEqual(["10 at 186"]);
  });

  it("needs the places of the cards, and keeps them", async () => {
    const { body } = await add(10, 186, { others: [] }).expect(400);
    expect(body.message).toBe("Place the tree's cards first.");
    const drawn = await add(10, 186).expect(200);
    await world
      .call("delete", "/relationships/tree/places?type=spells")
      .expect(400);
    await world.undo(drawn).expect(200);
    expect(await layout()).toEqual({
      direction: null,
      places: [],
      levels: [],
      requirements: [],
    });
  });

  it("moves lines along with the cards as one change, unless either moved meanwhile", async () => {
    const drawn = await add(10, 186).expect(200);
    const { levels, places } = drawn.body as TreeLayout;
    const [line] = levels;
    const entries = await prisma.ledgerEntry.count();
    const change = {
      seen: places,
      seenLevels: [{ id: line!.id, forward: 186 }],
      levels: [{ id: line!.id, forward: 200 }],
    };
    const tidied = await move([at("Super", 0, 240)], change).expect(200);
    expect(lines(tidied.body)).toEqual(["10 at 200"]);
    expect(await prisma.ledgerEntry.count()).toBe(entries + 1);
    await world.undo(tidied).expect(200);
    expect(lines(await layout())).toEqual(["10 at 186"]);

    await update(line!.id, { forward: 180 }).expect(200);
    await move([at("Super", 0, 240)], change).expect(409);
    expect(lines(await layout())).toEqual(["10 at 180"]);
  });

  it("keeps the changes of two authors who draw, move, and arrange at once", async () => {
    const other = await world.join("AUTHOR", "Ada");
    const both = await Promise.all([add(10, 186), add(20, 414, {}, other)]);
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    const drawn = await layout();
    expect(lines(drawn)).toEqual(["10 at 186", "20 at 414"]);
    const again = await Promise.all([
      update(drawn.levels[0]!.id, { forward: 150 }),
      update(drawn.levels[1]!.id, { level: 25 }, other),
      move([at("Fireball", 40, 0)]),
    ]);
    expect(again.map(({ status }) => status)).toEqual([200, 200, 200]);
    const saved = await layout();
    expect(lines(saved)).toEqual(["10 at 150", "25 at 414"]);
    expect(saved.places).toContainEqual(at("Fireball", 40, 0));

    // Of two lines that can't both be there, one is refused.
    const clash = await Promise.all([add(30, 642), add(30, 700, {}, other)]);
    expect(clash.map(({ status }) => status).sort()).toEqual([200, 400]);
  });

  it("shows a player the lines and levels without a hidden record, whose level still counts", async () => {
    await spell("Nightfire", { secret: true });
    await needs("Fireball", "Nightfire");
    const cult = await world.entity("ORGANIZATION", "Cult", { secret: true });
    await prisma.item.update({
      where: { entityId: ids.Fast },
      data: { fields: { school: cult.id } },
    });
    await add(10, 414, {
      others: [...shown(), at("Nightfire", 400, 456)],
    }).expect(200);
    await add("Rank of the Cult", 100, {
      link: { field: "school", entityId: cult.id },
    }).expect(200);
    const player = await world.join("PLAYER", "Pat");

    const everyone = {
      Fireball: "10",
      Super: "10",
      Fast: "10",
      Fun: "10",
      Duper: "10",
    };
    const seen = await layout(player);
    expect(lines(seen)).toEqual(["10 at 414"]);
    expect(required(seen)).toEqual(everyone);
    const page = await world.as(player, "get", "/entities/fast").expect(200);
    expect((page.body as EntityHub).requirement).toEqual({
      level: 10,
      name: null,
    });
    expect(
      await layout(
        player,
        `type=spells&linkField=school&linkEntityId=${cult.id}`,
      ),
    ).toMatchObject({ places: [], levels: [] });

    expect(required(await layout())).toEqual({
      ...everyone,
      Nightfire: "10",
      Super: "10 and Rank of the Cult",
      Fast: "10 and Rank of the Cult",
      Fun: "10 and Rank of the Cult",
      Duper: "10 and Rank of the Cult",
    });

    await add(20, 700, {}, player).expect(403);
    const [line] = seen.levels;
    await update(line!.id, { level: 3 }, player).expect(403);
    await remove(line!.id, player).expect(403);
  });

  it("tells the history what happened to a line", async () => {
    const drawn = await add(10, 186).expect(200);
    const [line] = drawn.body.levels;
    await update(line.id, { forward: 414 }).expect(200);
    await update(line.id, { name: "Bronze  Age" }).expect(200);
    const removed = await remove(line.id).expect(200);
    const history = (await world.call("get", "/history?targetModel=TreeLayout"))
      .body as HistoryListResponse;
    expect(history.entries.map(({ summary }) => summary)).toEqual([
      "Removed Bronze Age from the Spells tree",
      "Changed level 10 to Bronze Age in the Spells tree",
      "Moved a level line in the Spells tree",
      "Added level 10 to the Spells tree",
    ]);
    await world.undo(removed).expect(200);
    expect(lines(await layout())).toEqual(["Bronze Age at 414"]);
  });

  it("brings a deleted type's lines back with it, and is in the project's export", async () => {
    await add(10, 186).expect(200);
    const { body } = await world.call("get", "/export").expect(200);
    expect(body.treeLayouts[0].levels).toEqual([
      {
        id: expect.any(String),
        projectId: world.projectId,
        layoutId: body.treeLayouts[0].id,
        forward: 186,
        level: 10,
        name: null,
      },
    ]);
    await world
      .call("delete", "/entity-types/spells?entities=delete")
      .expect(204);
    const deleted = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetId: spells, operation: "DELETE" },
    });
    await world.call("post", `/history/${deleted.id}/undo`).expect(200);
    expect(required(await layout())).toEqual(past10);
  });

  it("is drawn, changed, removed, and read over MCP", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(world.projectId, world.owner.userId, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    const mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
    const arrange = async (input: object) => {
      const { ok } = await mcp.run("relationships", {
        arrange_tree: { typeSlug: "spells", ...input },
      });
      return [ok, lines(await layout())];
    };
    const ten = { level: 10, forward: 186 };
    expect(await arrange({ levels: [ten] })).toEqual([false, []]);
    expect(
      await arrange({
        cards: shown(),
        levels: [ten, { name: "Bronze Age", forward: 414 }],
      }),
    ).toEqual([true, ["10 at 186", "Bronze Age at 414"]]);

    const { data } = await mcp.run<TreeLayout>("get_tree", {
      typeSlug: "spells",
    });
    expect(required(data)).toEqual({ ...past10, Duper: "10 and Bronze Age" });
    const entity = await mcp.run<{ requirement?: object }>("get_entity", {
      entitySlug: "duper",
    });
    expect(entity.data.requirement).toEqual({ level: 10, name: "Bronze Age" });

    const [first, second] = data.levels;
    expect(
      await arrange({
        levels: [
          { id: first!.id, level: 12 },
          { id: second!.id, remove: true },
        ],
      }),
    ).toEqual([true, ["12 at 186"]]);
  });

  it("saves a call over MCP that changes cards, lines, and the direction whole or not at all, as one history entry", async () => {
    await add(10, 186).expect(200);
    const second = await add(20, 414).expect(200);
    const [ten, twenty] = (second.body as TreeLayout).levels;
    const before = await layout();
    const { key } = await module
      .get(ApiKeysService)
      .create(world.projectId, world.owner.userId, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    const mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
    const arrange = (input: object) =>
      mcp.run("relationships", {
        arrange_tree: { typeSlug: "spells", ...input },
      });
    const entries = () =>
      prisma.ledgerEntry.count({ where: { targetModel: "TreeLayout" } });
    const written = await entries();

    // The last line is refused, after cards, a removal, and a new start.
    for (const refused of [
      {
        direction: "up",
        cards: [at("Fireball", 5, 5)],
        levels: [
          { id: ten!.id, remove: true },
          { id: "gone", level: 3 },
        ],
      },
      {
        startOver: true,
        cards: [at("Fireball", 5, 5)],
        levels: [{ level: 5, forward: 600 }],
      },
      { startOver: true },
    ]) {
      expect((await arrange(refused)).ok).toBe(false);
      expect(await layout()).toEqual(before);
    }
    expect(await entries()).toBe(written);

    // Both lines move past where the other was, which only works together.
    const moved = shown().map((place) => ({
      ...place,
      forward: place.forward + 300,
    }));
    const saved = await arrange({
      startOver: true,
      direction: "up",
      cards: moved,
      levels: [
        { id: ten!.id, forward: 486 },
        { id: twenty!.id, forward: 714 },
        { name: "Bronze Age", forward: 900 },
      ],
    });
    expect(saved.ok, saved.text).toBe(true);
    const after = await layout();
    expect([after.direction, lines(after)]).toEqual([
      "up",
      ["10 at 486", "20 at 714", "Bronze Age at 900"],
    ]);
    expect(after.places).toEqual(
      [...moved].sort((a, b) => (a.entityId < b.entityId ? -1 : 1)),
    );
    expect(await entries()).toBe(written + 1);

    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetModel: "TreeLayout" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    await world
      .call("post", `/history/${entry.operationId ?? entry.id}/undo`)
      .expect(200);
    expect(await layout()).toEqual(before);
  });

  it("keeps a new card where it is shown when only a line moves along", async () => {
    await add(10, 186).expect(200);
    await spell("Ice");
    const ice = at("Ice", 456, 228);
    const [line] = (await layout()).levels;
    const saved = await world
      .call("put", "/relationships/tree/places", {
        ...view,
        moved: [at("Fireball", 0, 0)],
        others: [...shown().slice(1), ice],
        levels: [{ id: line!.id, forward: 190 }],
      })
      .expect(200);
    expect((saved.body as TreeLayout).places).toContainEqual(ice);
    expect(lines(await layout())).toEqual(["10 at 190"]);
  });

  it("finds for one record alone what it finds for it among all, in worlds of every shape", async () => {
    await cleanDatabase(prisma);
    world = await questWorld(app, prisma, module);
    const { projectId } = world;
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    let needing = 0;
    for (let round = 0; round < 25; round++) {
      await prisma.itemType.deleteMany({ where: { projectId } });
      await prisma.entity.deleteMany({ where: { projectId } });
      await prisma.treeLayout.deleteMany({ where: { projectId } });
      const types = await prisma.itemType.createManyAndReturn({
        data: ["Spells", "Techs"].map((name) => ({
          projectId,
          name,
          slug: name.toLowerCase(),
        })),
      });
      const records = await prisma.entity.createManyAndReturn({
        data: Array.from({ length: 14 }, (_, i) => ({
          projectId,
          type: i < 12 ? ("ITEM" as const) : ("CHARACTER" as const),
          name: `R${i}`,
          slug: `r${i}`,
        })),
      });
      const recordIds = records.map(({ id }) => id);
      const any = () => recordIds[random(recordIds.length)]!;
      const [school, hiddenSchool] = [recordIds[12]!, recordIds[13]!];
      const isHidden = (id: string) => id === hiddenSchool;
      await prisma.item.createMany({
        data: recordIds.slice(0, 12).map((entityId) => ({
          entityId,
          itemTypeId: types[random(2)]!.id,
          fields: { school: [school, hiddenSchool, null][random(3)] },
        })),
      });
      // Some of these are rings, and some lead out of a type.
      await prisma.relationship.createMany({
        data: Array.from({ length: random(18) }, () => ({
          projectId,
          sourceEntityId: any(),
          targetEntityId: any(),
          label: "Needs",
          meaning: (
            [null, "strong_against", "needs", "needs", "needs"] as const
          )[random(5)],
        })).filter((rel) => rel.sourceEntityId !== rel.targetEntityId),
      });
      const views = [
        {},
        { itemTypeId: types[0]!.id },
        { itemTypeId: types[1]!.id },
        { itemTypeId: types[0]!.id, linkField: "school", linkEntityId: school },
        {
          itemTypeId: types[1]!.id,
          linkField: "school",
          linkEntityId: hiddenSchool,
        },
      ].filter(() => random(3) > 0);
      for (const tree of views) {
        const names = ["Stone", "Bronze", "Iron"];
        await prisma.treeLayout.create({
          data: {
            projectId,
            ...tree,
            levels: {
              create: [100, 300, 500, 700]
                .slice(random(5))
                .map((forward, i) =>
                  random(2)
                    ? { forward, level: (i + 1) * 5 + random(5) }
                    : { forward, name: names[random(3)]! },
                ),
            },
            places: {
              // Also of records that aren't in the tree.
              create: recordIds
                .filter(() => random(4) > 0)
                .map((entityId) => ({
                  entityId,
                  forward: random(800),
                  side: 0,
                })),
            },
          },
        });
      }

      const all = await loadRequirements(prisma, projectId, isHidden);
      needing += all.size;
      const alone = await Promise.all(
        recordIds.map(async (id) => [
          id,
          await requirementOf(prisma, { projectId, id }, isHidden),
        ]),
      );
      expect(alone, `round ${round}`).toEqual(
        recordIds.map((id) => {
          const found = all.get(id);
          return [id, found ? { level: found.level, name: found.name } : null];
        }),
      );
    }
    expect(needing).toBeGreaterThan(50);
  }, 60_000);
});
