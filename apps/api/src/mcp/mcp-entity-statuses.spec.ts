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
 * MCP output drops null and undefined values (see slim in tool-utils), so a
 * change that needs a new event lists no eventId or eventName.
 */
describe("Status changes over MCP (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let mcp: TestMcpClient;
  let birthId: string;
  let endorId: string;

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

    const birth = await mcp.call<{ id: string }>("create_timeline_event", {
      name: "Birth",
      date: "0001-01-01",
    });
    birthId = birth.data.id;
    const endor = await mcp.call<{ id: string }>("create_timeline_event", {
      name: "Battle of Endor",
      date: "0023-03-01",
    });
    endorId = endor.data.id;
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  it("creates an entity with status changes and reads them back in timeline order with get_entity", async () => {
    const created = await mcp.call<{ slug: string; statuses: unknown[] }>(
      "create_entity",
      {
        type: "CHARACTER",
        name: "Anakin Skywalker",
        statuses: [
          { status: "Deceased", eventId: endorId, secret: true },
          { status: "Alive", eventId: birthId },
        ],
      },
    );
    const expected = [
      {
        id: expect.any(String),
        status: "Alive",
        secret: false,
        eventId: birthId,
        eventName: "Birth",
        eventDate: "0001-01-01",
        needsEvent: false,
      },
      {
        id: expect.any(String),
        status: "Deceased",
        secret: true,
        eventId: endorId,
        eventName: "Battle of Endor",
        eventDate: "0023-03-01",
        needsEvent: false,
      },
    ];
    expect(created.ok).toBe(true);
    expect(created.data.statuses).toEqual(expected);

    const read = await mcp.call<{ statuses: unknown[] }>("get_entity", {
      entitySlug: created.data.slug,
    });
    expect(read.data.statuses).toEqual(expected);
  });

  it("lists the status changes at an event in get_timeline_event", async () => {
    const event = await mcp.call<{ statusChanges: unknown[] }>(
      "get_timeline_event",
      { eventId: endorId },
    );
    expect(event.data.statusChanges).toEqual([
      {
        id: expect.any(String),
        status: "Deceased",
        secret: true,
        entity: {
          id: expect.any(String),
          name: "Anakin Skywalker",
          slug: "anakin-skywalker",
          type: "CHARACTER",
        },
      },
    ]);
  });

  it("flags a change whose event was deleted and keeps it when update_entity sends it back by id", async () => {
    await mcp.call("delete_timeline_event", { eventId: endorId });
    const read = await mcp.call<{ statuses: { id: string }[] }>("get_entity", {
      entitySlug: "anakin-skywalker",
    });
    const orphan = {
      id: expect.any(String),
      status: "Deceased",
      secret: true,
      eventDate: "0023-03-01",
      needsEvent: true,
    };
    expect(read.data.statuses[1]).toEqual(orphan);

    const updated = await mcp.call<{ statuses: unknown[] }>("update_entity", {
      entitySlug: "anakin-skywalker",
      statuses: [
        { status: "Alive", eventId: birthId },
        { status: "Deceased", secret: true, id: read.data.statuses[1]!.id },
      ],
    });
    expect(updated.ok).toBe(true);
    expect(updated.data.statuses).toEqual([
      expect.objectContaining({ status: "Alive", eventId: birthId }),
      orphan,
    ]);
  });

  it("returns the rule a rejected change breaks so the caller can fix it", async () => {
    const res = await mcp.call<{ error: string }>("update_entity", {
      entitySlug: "anakin-skywalker",
      statuses: [{ status: "Missing" }],
    });
    expect(res.ok).toBe(false);
    expect(res.data).toEqual({
      error: 'The status "Missing" needs a timeline event (eventId).',
    });
  });

  it("still writes the deprecated status field", async () => {
    const updated = await mcp.call<{ character: { status: string } }>(
      "update_entity",
      { entitySlug: "anakin-skywalker", character: { status: "deceased" } },
    );
    expect(updated.ok).toBe(true);
    expect(updated.data.character.status).toBe("deceased");
  });
});
