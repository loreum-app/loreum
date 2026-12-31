import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import {
  type HistoryListResponse,
  TREE_DIRECTIONS,
  type TreeLayout,
  type TreePlace,
} from "@loreum/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { heldTransaction, sessionsWait } from "../test/held-transaction";
import { TestMcpClient } from "../test/mcp-client";
import { questWorld, type QuestWorld } from "../test/quest-world";
import type { Session } from "../test/world-members";

describe("How a skill tree is laid out (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;
  /** Ids by name. */
  let ids: Record<string, string>;
  let spells: string;
  let school: { id: string; slug: string };

  beforeAll(async () => {
    process.env.COLLABORATION_ENABLED = "true";
    process.env.QUESTS_ENABLED = "true";
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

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
    school = await world.entity("ORGANIZATION", "Fire school");
    ids = {};
    for (const name of ["Spark", "Ember", "Frost"]) {
      ids[name] = (
        await world.entity("ITEM", name, { item: { itemTypeId: spells } })
      ).id;
    }
  });

  const at = (name: string, side: number, forward: number): TreePlace => ({
    entityId: ids[name]!,
    forward,
    side,
  });
  const move = (
    moved: TreePlace[],
    others: TreePlace[] = [],
    extra: object = {},
    session: Pick<Session, "cookie" | "csrfToken"> = world.owner,
  ) =>
    world.as(session, "put", "/relationships/tree/places", {
      type: "spells",
      link: null,
      moved,
      others,
      ...extra,
    });
  const setDirection = (
    direction: string,
    extra: object = {},
    session: Pick<Session, "cookie" | "csrfToken"> = world.owner,
  ) =>
    world.as(session, "put", "/relationships/tree/direction", {
      type: "spells",
      link: null,
      direction,
      ...extra,
    });
  const layout = async (
    query = "type=spells",
    session: Pick<Session, "cookie" | "csrfToken"> = world.owner,
  ) =>
    (await world.as(session, "get", `/relationships/tree?${query}`).expect(200))
      .body as TreeLayout;
  /** The places as "Ember 10,20": the side, and how far forward. */
  const placed = ({ places }: TreeLayout) =>
    places
      .map(({ entityId, forward, side }) => {
        const name = Object.keys(ids).find((key) => ids[key] === entityId);
        return `${name ?? entityId} ${side},${forward}`;
      })
      .sort();

  it("keeps moved cards, and the others where they were shown", async () => {
    expect(await layout()).toEqual({ direction: null, places: [] });
    await move([at("Ember", 300, -40)], [at("Spark", 0, 0)]).expect(200);
    // The second move finds Spark placed already.
    await move([at("Frost", 9, 9)], [at("Spark", 777, 777)]).expect(200);

    expect(placed(await layout())).toEqual([
      "Ember 300,-40",
      "Frost 9,9",
      "Spark 0,0",
    ]);
  });

  it("keeps an arrangement for each type and link", async () => {
    const link = { field: "school", entityId: school.id };
    await move([at("Ember", 1, 1)]).expect(200);
    await move([at("Ember", 3, 3)], [], { link }).expect(200);
    await move([at("Ember", 4, 4)], [], { type: null }).expect(200);

    expect([
      placed(await layout()),
      placed(
        await layout(`type=spells&linkField=school&linkEntityId=${school.id}`),
      ),
      placed(await layout("")),
    ]).toEqual([["Ember 1,1"], ["Ember 3,3"], ["Ember 4,4"]]);
  });

  it("keeps the moves of two authors who start on a new tree at once", async () => {
    const other = await world.join("AUTHOR", "Ada");
    const results = await Promise.all([
      move([at("Ember", 5, 5)], [at("Spark", 0, 0), at("Frost", 1, 1)]),
      move(
        [at("Frost", 8, 8)],
        [at("Spark", 0, 0), at("Ember", 2, 2)],
        {},
        other,
      ),
    ]);

    expect(results.map(({ status }) => status)).toEqual([200, 200]);
    expect(placed(await layout())).toEqual([
      "Ember 5,5",
      "Frost 8,8",
      "Spark 0,0",
    ]);
    // The tree of everything has no type, and still only one row.
    await Promise.all([
      move([at("Ember", 5, 5)], [], { type: null }),
      move([at("Frost", 8, 8)], [], { type: null }, other),
    ]);
    expect(placed(await layout(""))).toEqual(["Ember 5,5", "Frost 8,8"]);
  });

  it("keeps the moves of two authors who both have an older tree open", async () => {
    const other = await world.join("AUTHOR", "Ada");
    const shown = [at("Ember", 0, 0), at("Frost", 1, 1), at("Spark", 2, 2)];
    await move([shown[2]!], shown.slice(0, 2)).expect(200);
    await Promise.all([
      move([at("Ember", 50, 50)], [shown[1]!, shown[2]!]).expect(200),
      move([at("Frost", 80, 80)], [shown[0]!, shown[2]!], {}, other).expect(
        200,
      ),
    ]);
    expect(placed(await layout())).toEqual([
      "Ember 50,50",
      "Frost 80,80",
      "Spark 2,2",
    ]);
  });

  it("saves a move while another author's undo takes the tree's layout away", async () => {
    const first = await move([at("Ember", 1, 1)]).expect(200);
    // Both wait for the row, the undo before the move.
    const held = await heldTransaction(
      prisma,
      (tx) => tx.$queryRaw`SELECT "id" FROM "tree_layouts" FOR UPDATE`,
    );
    const undoing = world.undo(first).then((res) => res);
    await sessionsWait(prisma, 1);
    const moving = move([at("Spark", 9, 9)]).then((res) => res);
    await sessionsWait(prisma, 2);
    await held.commit();
    expect((await undoing).status).toBe(200);
    expect((await moving).status).toBe(200);
    expect(placed(await layout())).toEqual(["Spark 9,9"]);
  });

  it("undoes a move, and starting over", async () => {
    await move([at("Ember", 1, 1)], [at("Spark", 0, 0)]).expect(200);
    const second = await move([at("Ember", 50, 50)]).expect(200);
    await world.undo(second).expect(200);
    expect(placed(await layout())).toEqual(["Ember 1,1", "Spark 0,0"]);

    const cleared = await world
      .call("delete", "/relationships/tree/places?type=spells")
      .expect(200);
    expect(cleared.body).toEqual({ direction: null, places: [] });
    await world.undo(cleared).expect(200);
    expect(placed(await layout())).toEqual(["Ember 1,1", "Spark 0,0"]);
  });

  it("changes only the direction when the tree is turned, and back", async () => {
    await move([at("Ember", 0, 0), at("Spark", -228, 228)]).expect(200);
    const before = await layout();
    for (const direction of ["up", "across", "down"]) {
      const turned = await setDirection(direction).expect(200);
      expect(turned.body).toEqual({ direction, places: before.places });
    }
  });

  describe("tidying up", () => {
    /** Ember stays, and the others go into rows. */
    const tidy = (seen: TreePlace[]) =>
      move([at("Spark", 0, 228), at("Frost", 228, 228)], [at("Ember", 0, 0)], {
        seen,
      });
    const shown = () => [
      at("Ember", 0, 0),
      at("Spark", 14, 240),
      at("Frost", 250, 210),
    ];

    it("is one change, and undone at once", async () => {
      await move(shown()).expect(200);
      const entries = await prisma.ledgerEntry.count();
      const tidied = await tidy(shown()).expect(200);
      expect(placed(await layout())).toEqual([
        "Ember 0,0",
        "Frost 228,228",
        "Spark 0,228",
      ]);
      expect(await prisma.ledgerEntry.count()).toBe(entries + 1);
      await world.undo(tidied).expect(200);
      expect(placed(await layout())).toEqual([
        "Ember 0,0",
        "Frost 250,210",
        "Spark 14,240",
      ]);
    });

    it("refuses places that name a card twice, or more cards than a tree can place", async () => {
      await move(shown()).expect(200);
      const [ember, spark] = shown();
      await tidy([ember!, spark!, spark!]).expect(400);
      await tidy(
        Array.from({ length: 5001 }, (_, i) => ({
          entityId: `gone${i}`,
          forward: 0,
          side: i,
        })),
      ).expect(400);
      expect(placed(await layout())).toEqual([
        "Ember 0,0",
        "Frost 250,210",
        "Spark 14,240",
      ]);
    });

    it("never takes back a move that another author made meanwhile", async () => {
      const other = await world.join("AUTHOR", "Ada");
      await move(shown()).expect(200);
      // Ada's move is made, and waits to be saved, when the tidying starts.
      const held = await heldTransaction(
        prisma,
        (tx) => tx.$queryRaw`SELECT "id" FROM "tree_layouts" FOR UPDATE`,
      );
      const moving = move([at("Spark", 500, 500)], [], {}, other).then(
        (res) => res,
      );
      await sessionsWait(prisma, 1);
      const tidying = tidy(shown()).then((res) => res);
      await sessionsWait(prisma, 2);
      await held.commit();
      expect([(await moving).status, (await tidying).status]).toEqual([
        200, 409,
      ]);
      expect((await tidying).body.message).toBe(
        "Someone else moved cards just now. Try again.",
      );
      expect(placed(await layout())).toEqual([
        "Ember 0,0",
        "Frost 250,210",
        "Spark 500,500",
      ]);
    });

    it("keeps a move that another author makes from the older tree", async () => {
      const other = await world.join("AUTHOR", "Ada");
      await move(shown()).expect(200);
      await tidy(shown()).expect(200);
      const [ember, , frost] = shown();
      await move([at("Spark", 500, 500)], [ember!, frost!], {}, other).expect(
        200,
      );
      expect(placed(await layout())).toEqual([
        "Ember 0,0",
        "Frost 228,228",
        "Spark 500,500",
      ]);
    });
  });

  it("goes back to the app's arrangement when the first move is undone", async () => {
    const first = await move([at("Ember", 1, 1)], [at("Spark", 0, 0)]);
    await world.undo(first).expect(200);
    expect(await layout()).toEqual({ direction: null, places: [] });
  });

  it("undoes starting over without the card of a record deleted since", async () => {
    await move([at("Ember", 1, 1)], [at("Spark", 0, 0)]).expect(200);
    const cleared = await world.call(
      "delete",
      "/relationships/tree/places?type=spells",
    );
    await world.call("delete", "/entities/ember").expect(204);
    await world.undo(cleared).expect(200);
    expect(placed(await layout())).toEqual(["Spark 0,0"]);
  });

  describe("the direction", () => {
    it.each(TREE_DIRECTIONS)(
      "%s is saved for everyone, and undone",
      async (direction) => {
        const player = await world.join("PLAYER", "Pat");
        const before = direction === "down" ? "up" : "down";
        await setDirection(before).expect(200);
        const chosen = await setDirection(direction).expect(200);
        expect((await layout("type=spells", player)).direction).toBe(direction);

        await world.undo(chosen).expect(200);
        expect((await layout("type=spells", player)).direction).toBe(before);
      },
    );

    it("of a type holds for its links until they have their own", async () => {
      const link = { field: "school", entityId: school.id };
      const ofSchool = `type=spells&linkField=school&linkEntityId=${school.id}`;
      await setDirection("up").expect(200);
      expect((await layout(ofSchool)).direction).toBe("up");
      await setDirection("across", { link }).expect(200);
      expect([
        (await layout(ofSchool)).direction,
        (await layout()).direction,
      ]).toEqual(["across", "up"]);
    });

    it("isn't a player's to change, nor are the places", async () => {
      const player = await world.join("PLAYER", "Pat");
      await setDirection("up", {}, player).expect(403);
      await move([at("Ember", 1, 1)], [], {}, player).expect(403);
      await world
        .as(player, "delete", "/relationships/tree/places?type=spells")
        .expect(403);
      expect(await layout()).toEqual({ direction: null, places: [] });
    });
  });

  it("gives a player no place or link of a record they can't see", async () => {
    ids.Nightfire = (
      await world.entity("ITEM", "Nightfire", {
        secret: true,
        item: { itemTypeId: spells },
      })
    ).id;
    const cult = await world.entity("ORGANIZATION", "Cult", { secret: true });
    await move([at("Ember", 1, 1), at("Nightfire", 2, 2)]).expect(200);
    await move([at("Ember", 3, 3)], [], {
      link: { field: "school", entityId: cult.id },
    }).expect(200);
    const player = await world.join("PLAYER", "Pat");
    const ofCult = `type=spells&linkField=school&linkEntityId=${cult.id}`;

    expect(placed(await layout("type=spells", player))).toEqual(["Ember 1,1"]);
    expect(await layout(ofCult, player)).toEqual({
      direction: null,
      places: [],
    });
    expect(placed(await layout(ofCult))).toEqual(["Ember 3,3"]);
  });

  it("refuses records, types, and links that the world doesn't have", async () => {
    const elsewhere = await prisma.project.create({
      data: { name: "Other", slug: "other", ownerId: world.owner.userId },
    });
    const foreign = await prisma.entity.create({
      data: {
        projectId: elsewhere.id,
        type: "ITEM",
        name: "Foreign",
        slug: "foreign",
      },
    });
    const statuses = [
      await move([{ entityId: foreign.id, forward: 0, side: 0 }]),
      await move([at("Ember", 0, 0)], [], { type: "nothing" }),
      await move([at("Ember", 0, 0)], [], {
        link: { field: "school", entityId: foreign.id },
      }),
      await move([at("Ember", 0, 0)], [], {
        link: { field: "rank", entityId: school.id },
      }),
      await move([at("Ember", 0, 0)], [], {
        type: null,
        link: { field: "school", entityId: school.id },
      }),
      await move([at("Ember", 0.5, 0)]),
      await move([at("Ember", 1_000_001, 0)]),
      await move([at("Ember", 0, 0), at("Ember", 1, 1)]),
      await move([]),
      await setDirection("sideways"),
    ].map(({ status }) => status);
    expect(statuses).toEqual([
      404, 404, 404, 400, 400, 400, 400, 400, 400, 400,
    ]);

    // Half a link names no tree, and never the whole type's.
    await move([at("Ember", 0, 0)]).expect(200);
    for (const half of ["linkField=school", `linkEntityId=${school.id}`]) {
      const query = `type=spells&${half}`;
      await world.call("get", `/relationships/tree?${query}`).expect(400);
      await world
        .call("delete", `/relationships/tree/places?${query}`)
        .expect(400);
    }
    expect(placed(await layout())).toEqual(["Ember 0,0"]);

    // A card shown to the author can be gone by now, and is left out.
    await move(
      [at("Ember", 0, 0)],
      [{ entityId: foreign.id, forward: 5, side: 5 }],
    ).expect(200);
    expect(placed(await layout())).toEqual(["Ember 0,0"]);
  });

  describe("a card dropped on empty space", () => {
    const drop = (name: string, side: number, forward: number) =>
      world.call("post", "/relationships/new-entity", {
        entity: { type: "ITEM", name, item: { itemTypeId: spells } },
        otherEntitySlug: "ember",
        newEntityIs: "source",
        label: "Needs",
        targetLabel: "Needed by",
        meaning: "needs",
        place: {
          type: "spells",
          link: null,
          forward,
          side,
          others: [at("Ember", 0, 0), at("Spark", 200, 0)],
        },
      });

    it("is saved with its line and place, and undone with them", async () => {
      const dropped = await drop("Blaze", 160, -90).expect(201);
      ids.Blaze = dropped.body.id;
      expect(placed(await layout())).toEqual([
        "Blaze 160,-90",
        "Ember 0,0",
        "Spark 200,0",
      ]);
      const history = (await world.call("get", "/history?limit=5"))
        .body as HistoryListResponse;
      const entry = history.entries.find(
        ({ id }) => id === dropped.headers["loreum-history-entry"],
      );
      expect(entry).toMatchObject({ targetModel: "Entity", batch: true });

      await world.undo(dropped).expect(200);
      expect(await layout()).toEqual({ direction: null, places: [] });
      await world.call("get", "/entities/blaze").expect(404);
    });

    it("can be undone after the tree was arranged further", async () => {
      const dropped = await drop("Blaze", 160, -90).expect(201);
      ids.Blaze = dropped.body.id;
      await move([at("Blaze", 20, 20), at("Spark", 30, 30)]).expect(200);

      await world.undo(dropped).expect(200);
      expect(placed(await layout())).toEqual(["Ember 0,0", "Spark 30,30"]);
    });

    it("leaves the changes before it to be undone, after a later move kept the tree", async () => {
      const firstMove = await move([at("Ember", 5, 5)], [at("Spark", 0, 0)]);
      const dropped = await drop("Blaze", 160, -90).expect(201);
      ids.Blaze = dropped.body.id;
      const lastMove = await move([at("Spark", 30, 30)]).expect(200);

      await world.undo(dropped).expect(200);
      expect(placed(await layout())).toEqual(["Ember 5,5", "Spark 30,30"]);
      // It is undone once, and the first move still waits for the last one.
      await world.undo(dropped).expect(409);
      await world.undo(firstMove).expect(409);

      await world.undo(lastMove).expect(200);
      expect(placed(await layout())).toEqual(["Ember 5,5", "Spark 0,0"]);
      await world.undo(firstMove).expect(200);
      expect(await layout()).toEqual({ direction: null, places: [] });

      // The history says that the drop was undone, and not its part that
      // stayed in the tree.
      const parts = await prisma.ledgerEntry.findMany({
        where: { operationId: dropped.headers["loreum-history-entry"] },
        select: { targetModel: true, undoneByEntryId: true },
      });
      expect(
        parts
          .filter(({ undoneByEntryId }) => undoneByEntryId === null)
          .map(({ targetModel }) => targetModel),
      ).toEqual(["TreeLayout"]);
    });

    it("keeps the places of other cards when a change before it is undone", async () => {
      await setDirection("down").expect(200);
      await move([at("Spark", 1, 1)]).expect(200);
      const second = await move([at("Spark", 2, 2)]).expect(200);
      // The drop is the first to place Ember.
      const dropped = await drop("Blaze", 160, -90).expect(201);
      const lastMove = await move([at("Frost", 70, 70)]).expect(200);
      await world.undo(dropped).expect(200);
      await world.undo(lastMove).expect(200);
      await world.undo(second).expect(200);
      expect(placed(await layout())).toEqual(["Ember 0,0", "Spark 1,1"]);
    });

    it("saves nothing when its place is refused", async () => {
      await drop("Blaze", 2_000_000, 0).expect(400);
      await world.call("get", "/entities/blaze").expect(404);
    });
  });

  it("brings a deleted record's card, link, and type back with it", async () => {
    const link = { field: "school", entityId: school.id };
    const ofSchool = `type=spells&linkField=school&linkEntityId=${school.id}`;
    await setDirection("up").expect(200);
    await move([at("Ember", 1, 1)], [at("Spark", 0, 0)]).expect(200);
    await move([at("Ember", 2, 2)], [at("Spark", 9, 9)], { link }).expect(200);
    const undoDelete = async (targetId: string) => {
      const deleted = await prisma.ledgerEntry.findFirstOrThrow({
        where: { targetId, operation: "DELETE" },
        orderBy: { createdAt: "desc" },
      });
      await world.call("post", `/history/${deleted.id}/undo`).expect(200);
    };

    await world.call("delete", "/entities/ember").expect(204);
    expect(placed(await layout())).toEqual(["Spark 0,0"]);
    await undoDelete(ids.Ember!);
    expect(placed(await layout())).toEqual(["Ember 1,1", "Spark 0,0"]);

    await world.call("delete", `/entities/${school.slug}`).expect(204);
    expect(placed(await layout(ofSchool))).toEqual([]);
    await undoDelete(school.id);
    expect(placed(await layout(ofSchool))).toEqual(["Ember 2,2", "Spark 9,9"]);

    await world
      .call("delete", "/entity-types/spells?entities=delete")
      .expect(204);
    expect(await layout()).toEqual({ direction: null, places: [] });
    await undoDelete(spells);
    const restored = await layout();
    expect([restored.direction, placed(restored)]).toEqual([
      "up",
      ["Ember 1,1", "Spark 0,0"],
    ]);
  });

  it("says in the history what changed", async () => {
    await move([at("Ember", 1, 1)]).expect(200);
    await move([at("Ember", 2, 2)]).expect(200);
    await setDirection("up").expect(200);
    await world
      .call("delete", "/relationships/tree/places?type=spells")
      .expect(200);
    const history = (await world.call("get", "/history?targetModel=TreeLayout"))
      .body as HistoryListResponse;
    expect(history.entries.map(({ summary }) => summary)).toEqual([
      "Cleared the places of the cards in the Spells tree",
      "Changed the direction of the Spells tree",
      "Moved cards in the Spells tree",
      "Moved cards in the Spells tree",
    ]);
  });

  it("is in the project's export", async () => {
    await setDirection("up").expect(200);
    await move([at("Ember", 1, 2)]).expect(200);
    const { body } = await world.call("get", "/export").expect(200);
    expect(body.treeLayouts).toEqual([
      expect.objectContaining({
        itemTypeId: spells,
        linkField: null,
        direction: "up",
        places: [
          {
            projectId: world.projectId,
            layoutId: body.treeLayouts[0].id,
            entityId: ids.Ember,
            forward: 2,
            side: 1,
          },
        ],
      }),
    ]);
  });

  const mcpClient = async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(world.projectId, world.owner.userId, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    return new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
  };

  it("refuses to undo lines and a tree change made together once the tree changed", async () => {
    const mcp = await mcpClient();
    const written = await mcp.run("relationships", {
      create: [
        {
          sourceEntitySlug: "spark",
          targetEntitySlug: "ember",
          label: "Needs",
          targetLabel: "Needed by",
          meaning: "needs",
        },
      ],
      arrange_tree: { typeSlug: "spells", cards: [at("Ember", 10, 20)] },
    });
    expect(written.ok, written.text).toBe(true);
    const { operationId } = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetModel: "TreeLayout" },
    });
    await move([at("Ember", 30, 30)]).expect(200);

    await world.call("post", `/history/${operationId}/undo`).expect(409);
    expect(await prisma.relationship.count()).toBe(1);
    expect(placed(await layout())).toEqual(["Ember 30,30"]);
  });

  it("moves, turns, and starts over over MCP, each only when asked", async () => {
    const mcp = await mcpClient();
    const arrange = async (input: object) => {
      const { ok } = await mcp.run("relationships", {
        arrange_tree: { typeSlug: "spells", ...input },
      });
      const saved = await layout();
      return [ok, saved.direction, placed(saved)];
    };
    expect(await arrange({ cards: [at("Ember", 1, 2)] })).toEqual([
      true,
      null,
      ["Ember 1,2"],
    ]);
    expect(await arrange({ direction: "up" })).toEqual([
      true,
      "up",
      ["Ember 1,2"],
    ]);
    expect(await arrange({})).toEqual([false, "up", ["Ember 1,2"]]);
    expect(
      await arrange({ startOver: true, cards: [at("Spark", 3, 4)] }),
    ).toEqual([true, "up", ["Spark 3,4"]]);
    expect(await arrange({ startOver: true })).toEqual([true, "up", []]);
  });

  it("is read and changed over MCP", async () => {
    const mcp = await mcpClient();
    const written = await mcp.run("relationships", {
      arrange_tree: {
        typeSlug: "spells",
        direction: "up",
        cards: [at("Ember", 10, 20)],
      },
    });
    expect(written.ok, written.text).toBe(true);
    const read = await mcp.run<TreeLayout>("get_tree", { typeSlug: "spells" });
    expect([read.data.direction, placed(read.data)]).toEqual([
      "up",
      ["Ember 10,20"],
    ]);
  });
});
