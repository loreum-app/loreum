import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";

interface Named {
  id: string;
  name: string;
  secret: boolean;
}
interface Status {
  id: string;
  status: string;
  secret: boolean;
  eventId?: string;
}

describe("Name and status patches over MCP (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let mcp: TestMcpClient;
  let projectId: string;
  let birthId: string;
  let deathId: string;
  let returnId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module);
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Galaxy" });
    projectId = project.id;
    const key = await module.get(ApiKeysService).create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    mcp = new TestMcpClient(app, `/v1/mcp/${project.slug}`, key.key);
    const event = async (name: string, date: string) =>
      (await mcp.run<{ id: string }>("create_timeline_event", { name, date }))
        .data.id;
    birthId = await event("Birth", "0001-01-01");
    deathId = await event("Death", "0004-05-01");
    returnId = await event("Return", "0004-06-01");
    await mcp.run("create_entity", {
      type: "CHARACTER",
      name: "Anakin Skywalker",
      names: [{ name: "Ani" }, { name: "Vader" }],
      statuses: [
        { status: "Born", eventId: birthId },
        { status: "Deceased", eventId: deathId },
      ],
    });
  });

  async function read() {
    const res = await mcp.run<{ names: Named[]; statuses: Status[] }>(
      "get_entity",
      { entitySlug: "anakin-skywalker" },
    );
    return {
      names: res.data.names.map(({ id, name, secret }) => ({
        id,
        name,
        secret,
      })),
      statuses: res.data.statuses.map(({ id, status, secret, eventId }) => ({
        id,
        status,
        secret,
        eventId,
      })),
    };
  }

  it("changes single names and statuses with update_entity, and undo puts them back", async () => {
    const before = await read();
    const [ani, vader] = before.names as [Named, Named];
    const [born, deceased] = before.statuses as [Status, Status];

    const patched = await mcp.run("update_entity", {
      entitySlug: "anakin-skywalker",
      namesPatch: {
        update: [{ id: vader.id, secret: true }],
        remove: [ani.id],
        add: [{ name: "Chosen One" }],
      },
      statusesPatch: {
        update: [{ id: deceased.id, eventId: returnId }],
      },
    });
    expect(patched.ok).toBe(true);
    const after = await read();
    expect(after).toEqual({
      names: [
        { id: vader.id, name: "Vader", secret: true },
        { id: expect.any(String), name: "Chosen One", secret: false },
      ],
      statuses: [
        { id: born.id, status: "Born", secret: false, eventId: birthId },
        {
          id: deceased.id,
          status: "Deceased",
          secret: false,
          eventId: returnId,
        },
      ],
    });

    const edit = await prisma.ledgerEntry.findFirstOrThrow({
      where: { projectId, operation: "UPDATE", targetModel: "Entity" },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    const undone = await mcp.run("undo_change", { entryId: edit.id });
    expect(undone.ok).toBe(true);

    const restored = await read();
    expect({
      names: restored.names.map(({ name, secret }) => ({ name, secret })),
      statuses: restored.statuses,
    }).toEqual({
      names: [
        { name: "Ani", secret: false },
        { name: "Vader", secret: false },
      ],
      statuses: before.statuses,
    });
  });

  it("refuses a patch that names an id the entity doesn't have, and changes nothing", async () => {
    const before = await read();

    const res = await mcp.run("update_entity", {
      entitySlug: "anakin-skywalker",
      statusesPatch: { remove: ["gone"] },
    });

    expect(res.ok).toBe(false);
    expect(await read()).toEqual(before);
  });
});
