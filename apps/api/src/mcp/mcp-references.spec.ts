import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import {
  createTestApp,
  createAuthenticatedUser,
  cleanDatabase,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { ReferencesService } from "../references/references.service";

describe("References over MCP (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let rw: TestMcpClient;
  let ro: TestMcpClient;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    const { user } = await createAuthenticatedUser(prisma, module);
    const project = await module
      .get(ProjectsService)
      .create(user.id, { name: "Reference World" });
    const keys = module.get(ApiKeysService);
    const readWrite = await keys.create(project.id, user.id, {
      name: "rw",
      permissions: "READ_WRITE",
    });
    const readOnly = await keys.create(project.id, user.id, {
      name: "ro",
      permissions: "READ_ONLY",
    });
    rw = new TestMcpClient(app, `/v1/mcp/${project.slug}`, readWrite.key);
    ro = new TestMcpClient(app, `/v1/mcp/${project.slug}`, readOnly.key);

    await rw.call("create_entity", { type: "CHARACTER", name: "Kael" });
    await rw.call("create_entity", { type: "CHARACTER", name: "Rook" });
    await rw.call("create_entity", { type: "LOCATION", name: "Rook" });
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  it("reports which references resolved, which didn't, and which are ambiguous", async () => {
    const res = await rw.call<{ references: unknown }>("create_entity", {
      type: "CHARACTER",
      name: "Ilsa Vane",
      description:
        "Trained by [[Kael]], met [[Rook]], never found [[Saltmere]].",
    });

    expect(res.ok).toBe(true);
    expect(res.data.references).toEqual({
      resolved: [
        {
          target: "Kael",
          resolvesTo: { model: "Entity", name: "Kael", id: expect.any(String) },
        },
      ],
      unresolved: [{ target: "Saltmere", field: "description" }],
      ambiguous: [
        {
          target: "Rook",
          field: "description",
          candidates: [
            { model: "Entity", name: "Rook", kind: "CHARACTER" },
            { model: "Entity", name: "Rook", kind: "LOCATION" },
          ],
        },
      ],
    });
  });

  it("omits the report when the text holds no references", async () => {
    const res = await rw.call<Record<string, unknown>>("create_lore_article", {
      title: "The Ember Rite",
      content: "Each dusk the choir feeds the caldera.",
    });
    expect(res.ok).toBe(true);
    expect(res.data).not.toHaveProperty("references");
  });

  it("lists what links to an entity in get_entity, for read-only credentials too", async () => {
    const res = await ro.call<{ linkedFrom: unknown }>("get_entity", {
      entitySlug: "kael",
    });
    expect(res.ok).toBe(true);
    expect(res.data.linkedFrom).toEqual([
      {
        model: "Entity",
        title: "Ilsa Vane",
        slug: "ilsa-vane",
        mentions: [
          {
            field: "description",
            snippet:
              "Trained by [[Kael]], met [[Rook]], never found [[Saltmere]].",
          },
        ],
      },
    ]);
  });

  it("returns a committed write even when the reference report fails", async () => {
    const references = module.get(ReferencesService);
    vi.spyOn(references, "reportForSource").mockRejectedValueOnce(
      new Error("connection reset"),
    );

    const res = await rw.call<Record<string, unknown>>("create_entity", {
      type: "CHARACTER",
      name: "Sera",
      description: "Prays with [[Kael]].",
    });

    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({
      name: "Sera",
      referencesNote:
        "The write succeeded, but the reference report is unavailable right now.",
    });
    expect(res.data).not.toHaveProperty("references");
    expect(await prisma.entity.count({ where: { name: "Sera" } })).toBe(1);
  });

  it("rejects a colon in a custom type name", async () => {
    const res = await rw.call("create_entity_type", { name: "Spell: Fire" });
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res.data)).toContain(
      "name can't contain a colon, because custom type names are used as reference prefixes",
    );
  });

  it("documents the syntax on tools that write text", async () => {
    const tools = await rw.listToolsFull();
    const update = tools.find((t) => t.name === "update_scene");
    expect(update?.description).toContain("[[Location:Saltmere]]");
  });
});
