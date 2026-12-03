import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";

/*
 * MCP output drops null and undefined values (see slim in tool-utils), so the
 * expected names below list only the ends that are set.
 */
describe("Other names over MCP (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let mcp: TestMcpClient;
  let fallId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module);
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Galaxy" });
    const key = await module.get(ApiKeysService).create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    mcp = new TestMcpClient(app, `/v1/mcp/${project.slug}`, key.key);

    const fall = await mcp.call<{ id: string }>("create_timeline_event", {
      name: "Fall of the Jedi",
      date: "0019-05-01",
    });
    fallId = fall.data.id;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  it("creates an entity with other names and reads them back with get_entity", async () => {
    const created = await mcp.call<{ slug: string; names: unknown[] }>(
      "create_entity",
      {
        type: "CHARACTER",
        name: "Anakin Skywalker",
        names: [
          { name: "Darth Vader", start: { eventId: fallId } },
          { name: "Ani", secret: true, end: { date: "0009-12-31" } },
        ],
      },
    );
    const expected = [
      {
        id: expect.any(String),
        name: "Darth Vader",
        secret: false,
        start: {
          eventId: fallId,
          eventName: "Fall of the Jedi",
          eventDate: "0019-05-01",
        },
      },
      {
        id: expect.any(String),
        name: "Ani",
        secret: true,
        end: { date: "0009-12-31" },
      },
    ];
    expect(created.ok).toBe(true);
    expect(created.data.names).toEqual(expected);

    const read = await mcp.call<{ names: unknown[] }>("get_entity", {
      entitySlug: created.data.slug,
    });
    expect(read.data.names).toEqual(expected);
  });

  it("replaces the other names with update_entity and finds the entity by them", async () => {
    const updated = await mcp.call<{ names: unknown[] }>("update_entity", {
      entitySlug: "anakin-skywalker",
      names: [{ name: "Lord Vader" }],
    });
    expect(updated.ok).toBe(true);
    expect(updated.data.names).toEqual([
      { id: expect.any(String), name: "Lord Vader", secret: false },
    ]);

    const listed = await mcp.call<{ name: string }[]>("list_entities", {
      q: "lord vader",
    });
    expect(listed.data.map((e) => e.name)).toEqual(["Anakin Skywalker"]);
  });

  it("reports the name that applies at an event in get_timeline", async () => {
    await mcp.call("update_entity", {
      entitySlug: "anakin-skywalker",
      names: [{ name: "Darth Vader", start: { eventId: fallId } }],
    });
    await mcp.call("create_timeline_event", {
      name: "Battle of Yavin",
      date: "0019-09-01",
      entitySlugs: ["anakin-skywalker"],
    });

    const timeline = await mcp.call<
      { name: string; entities: Record<string, unknown>[] }[]
    >("get_timeline", { entitySlug: "anakin-skywalker" });
    expect(timeline.data).toEqual([
      expect.objectContaining({
        name: "Battle of Yavin",
        entities: [
          {
            id: expect.any(String),
            name: "Anakin Skywalker",
            slug: "anakin-skywalker",
            type: "CHARACTER",
            displayName: "Darth Vader",
          },
        ],
      }),
    ]);
  });

  it("returns the rule a rejected name breaks so the caller can fix it", async () => {
    const res = await mcp.call<{ error: string }>("update_entity", {
      entitySlug: "anakin-skywalker",
      names: [{ name: "Anakin Skywalker" }],
    });
    expect(res.ok).toBe(false);
    expect(res.data).toEqual({
      error: '"Anakin Skywalker" is already this entity\'s main name.',
    });
  });
});
