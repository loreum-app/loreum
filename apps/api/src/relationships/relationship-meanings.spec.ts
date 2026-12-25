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
