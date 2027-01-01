import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import type { Relationship } from "@loreum/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { PrismaService } from "../prisma/prisma.service";
import { cleanDatabase, createTestApp } from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { questWorld, type QuestWorld } from "../test/quest-world";

describe("What a relationship means (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let world: QuestWorld;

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
    await world.entity("ITEM", "Spark");
    await world.entity("ITEM", "Ember");
    await world.entity("ITEM", "Frost");
  });

  const link = (from: string, to: string, extra: object = {}) =>
    world.call("post", "/relationships", {
      sourceEntitySlug: from,
      targetEntitySlug: to,
      label: "Needs",
      targetLabel: "Needed by",
      ...extra,
    });

  const list = async (query = "") =>
    (
      (await world.call("get", `/relationships${query}`).expect(200))
        .body as Relationship[]
    )
      .map((r) => `${r.sourceEntity.name} ${r.meaning} ${r.targetEntity.name}`)
      .sort();

  it("names the history entry that brings a deleted relationship back", async () => {
    const { body } = await link("ember", "spark", { meaning: "needs" });
    const deleted = await world
      .call("delete", `/relationships/${(body as Relationship).id}`)
      .expect(204);
    expect(await list("?meaning=any")).toEqual([]);

    await world
      .call("post", `/history/${deleted.headers["loreum-history-entry"]}/undo`)
      .expect(200);
    expect(await list("?meaning=any")).toEqual(["Ember needs Spark"]);
  });

  it("lists relationships by what they mean", async () => {
    await link("ember", "spark", { meaning: "needs" }).expect(201);
    await link("ember", "frost", { meaning: "strong_against" }).expect(201);
    await link("spark", "frost").expect(201);

    expect([
      await list(),
      await list("?meaning=any"),
      await list("?meaning=needs"),
    ]).toEqual([
      ["Ember needs Spark", "Ember strong_against Frost", "Spark null Frost"],
      ["Ember needs Spark", "Ember strong_against Frost"],
      ["Ember needs Spark"],
    ]);
    await world.call("get", "/relationships?meaning=hates").expect(400);
  });

  it("changes and removes a meaning, and undo brings it back", async () => {
    const { body } = await link("ember", "spark", { meaning: "needs" });
    const path = `/relationships/${body.id}`;
    await world.call("patch", path, { description: "At once" }).expect(200);
    expect(await list()).toEqual(["Ember needs Spark"]);

    const removed = await world.call("patch", path, { meaning: null });
    expect(removed.body.meaning).toBeNull();
    const change = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetId: body.id, operation: "UPDATE" },
      orderBy: { createdAt: "desc" },
    });
    await world.call("post", `/history/${change.id}/undo`).expect(200);
    expect(await list()).toEqual(["Ember needs Spark"]);
  });

  describe("creating an entity with its first line", () => {
    const add = (name: string, extra: object = {}) =>
      world.call("post", "/relationships/new-entity", {
        entity: { type: "ITEM", name },
        otherEntitySlug: "ember",
        newEntityIs: "source",
        label: "Needs",
        targetLabel: "Needed by",
        meaning: "needs",
        ...extra,
      });
    const names = async () =>
      (
        (await world.call("get", "/entities?type=ITEM").expect(200)).body as {
          name: string;
        }[]
      ).map(({ name }) => name);

    it("saves both at either end, and one undo takes both back", async () => {
      const above = await add("Blaze").expect(201);
      const below = await add("Tinder", { newEntityIs: "target" }).expect(201);
      expect([above.body.slug, await list()]).toEqual([
        "blaze",
        ["Blaze needs Ember", "Ember needs Tinder"],
      ]);

      await world.undo(below).expect(200);
      expect([await names(), await list()]).toEqual([
        ["Blaze", "Ember", "Frost", "Spark"],
        ["Blaze needs Ember"],
      ]);
    });

    it("saves no entity when the line can't be saved", async () => {
      await add("Blaze", { otherEntitySlug: "nothing" }).expect(404);
      await add("Blaze", { label: "" }).expect(400);
      await add("Blaze", { entity: { type: "ITEM", name: "" } }).expect(400);
      expect(await names()).toEqual(["Ember", "Frost", "Spark"]);
    });

    it("is for authors only", async () => {
      const player = await world.join("PLAYER", "Pat");
      await world
        .as(player, "post", "/relationships/new-entity", {
          entity: { type: "ITEM", name: "Blaze" },
          otherEntitySlug: "ember",
          newEntityIs: "source",
          label: "Needs",
          targetLabel: "Needed by",
        })
        .expect(403);
    });
  });

  it("refuses a meaning on a membership and on an entity with itself", async () => {
    await world.entity("CHARACTER", "Mira");
    await world.entity("ORGANIZATION", "Tidewardens");
    await link("mira", "tidewardens", {
      kind: "membership",
      meaning: "needs",
    }).expect(400);
    const itself = await link("ember", "ember", { meaning: "needs" });
    const member = await link("mira", "tidewardens", { kind: "membership" });
    const changed = await world.call(
      "patch",
      `/relationships/${member.body.id}`,
      { meaning: "needs" },
    );

    expect([itself.status, itself.body.message]).toEqual([
      400,
      "An entity can't need itself.",
    ]);
    expect(changed.status).toBe(400);
  });

  it("refuses to say the same thing of the same two records twice", async () => {
    await link("ember", "spark", { meaning: "needs" }).expect(201);
    const again = await link("ember", "spark", { meaning: "needs" });
    const plain = await link("ember", "spark").expect(201);
    const changed = await world.call(
      "patch",
      `/relationships/${plain.body.id}`,
      { meaning: "needs" },
    );
    await link("spark", "ember", { meaning: "needs" }).expect(201);
    await link("ember", "spark", { meaning: "strong_against" }).expect(201);

    expect([again.status, again.body.message, changed.status]).toEqual([
      409,
      "The world already has a relationship that says Ember needs Spark.",
      409,
    ]);
    expect(await list("?meaning=any")).toEqual([
      "Ember needs Spark",
      "Ember strong_against Spark",
      "Spark needs Ember",
    ]);
  });

  it("saves one of several identical requests sent at once", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        link("ember", "spark", { meaning: "needs" }),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([
      201, 409, 409, 409, 409,
    ]);
    expect(await list()).toEqual(["Ember needs Spark"]);
  });

  it("doesn't undo a delete that would say the same thing twice", async () => {
    const { body } = await link("ember", "spark", { meaning: "needs" });
    await world.call("delete", `/relationships/${body.id}`).expect(204);
    await link("ember", "spark", { meaning: "needs" }).expect(201);
    const deletion = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetId: body.id, operation: "DELETE" },
    });
    const refused = await world.call("post", `/history/${deletion.id}/undo`);

    expect([refused.status, refused.body.message]).toEqual([
      409,
      "This change can't be undone: the world already has a relationship that says Ember needs Spark.",
    ]);
    expect(await list()).toEqual(["Ember needs Spark"]);
  });

  it("swaps the direction, and undo swaps it back", async () => {
    const { body } = await link("ember", "spark", { meaning: "needs" });
    const swapped = await world
      .call("patch", `/relationships/${body.id}`, { swapEnds: true })
      .expect(200);
    expect(swapped.body).toMatchObject({
      label: "Needs",
      targetLabel: "Needed by",
    });
    expect(await list()).toEqual(["Spark needs Ember"]);

    const change = await prisma.ledgerEntry.findFirstOrThrow({
      where: { targetId: body.id, operation: "UPDATE" },
    });
    await world.call("post", `/history/${change.id}/undo`).expect(200);
    expect(await list()).toEqual(["Ember needs Spark"]);
  });

  it("refuses to swap a membership or into a direction that is taken", async () => {
    await world.entity("CHARACTER", "Mira");
    await world.entity("ORGANIZATION", "Tidewardens");
    const member = await link("mira", "tidewardens", { kind: "membership" });
    const { body } = await link("ember", "spark", { meaning: "needs" });
    await link("spark", "ember", { meaning: "needs" }).expect(201);
    const swap = async (id: string) =>
      (await world.call("patch", `/relationships/${id}`, { swapEnds: true }))
        .status;

    expect([await swap(member.body.id), await swap(body.id)]).toEqual([
      400, 409,
    ]);
  });

  it("gives a player no requirement of a secret record", async () => {
    await world.entity("ITEM", "Nightfire", { secret: true });
    await link("ember", "spark", { meaning: "needs" }).expect(201);
    await link("ember", "nightfire", { meaning: "needs" }).expect(201);
    await link("frost", "spark", { meaning: "needs", secret: true }).expect(
      201,
    );
    const player = await world.join("PLAYER", "pia");

    const seen = await world
      .as(player, "get", "/relationships?meaning=any")
      .expect(200);
    expect(
      (seen.body as Relationship[]).map((r) => r.targetEntity.name),
    ).toEqual(["Spark"]);
    expect(seen.text).not.toContain("Nightfire");
  });

  it("writes and filters meanings over MCP", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(world.projectId, world.owner.userId, {
        name: "rw",
        permissions: "READ_WRITE",
      });
    const mcp = new TestMcpClient(app, `/v1/mcp/${world.slug}`, key);
    const written = await mcp.run("relationships", {
      create: [
        {
          sourceEntitySlug: "ember",
          targetEntitySlug: "spark",
          label: "Needs",
          targetLabel: "Needed by",
          meaning: "needs",
        },
        {
          sourceEntitySlug: "ember",
          targetEntitySlug: "frost",
          label: "Rival of",
          targetLabel: "Rival of",
        },
      ],
    });
    expect(written.ok, written.text).toBe(true);
    const read = await mcp.run<Relationship[]>("list_relationships", {
      meaning: "any",
    });
    expect(read.data.map((r) => [r.label, r.meaning])).toEqual([
      ["Needs", "needs"],
    ]);
  });
});
