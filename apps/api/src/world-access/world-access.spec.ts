import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { randomUUID } from "crypto";
import { INestApplication } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AppConfig } from "../config/app.config";
import { ConnectionsService } from "../oauth/connections.service";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";

/**
 * Pins who may reach a world while the owner is its only role: everyone else
 * gets the 404 a missing world gets, through a session, an API key, or MCP.
 */
describe("World access", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;

  type Session = { cookie: string; csrfToken: string; userId: string };
  let owner: Session;
  let stranger: Session;
  let slug: string;
  let projectId: string;

  const NOT_FOUND = {
    message: "Project not found",
    error: "Not Found",
    statusCode: 404,
  };

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const signIn = async (email: string): Promise<Session> => {
      const auth = await createAuthenticatedUser(prisma, module, { email });
      return {
        cookie: auth.cookie,
        csrfToken: auth.csrfToken,
        userId: auth.user.id,
      };
    };
    owner = await signIn("gm@example.com");
    stranger = await signIn("stranger@example.com");
    const project = await module
      .get(ProjectsService)
      .create(owner.userId, { name: "Saltmere" });
    slug = project.slug;
    projectId = project.id;
    await as(owner, "post", `/v1/projects/${slug}/entities`)
      .send({ type: "CHARACTER", name: "Kael" })
      .expect(201);
  });

  function as(
    session: Session,
    method: "get" | "post" | "patch" | "delete",
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set("Cookie", session.cookie)
      .set("x-csrf-token", session.csrfToken);
  }

  function withKey(
    key: string,
    method: "get" | "post" | "patch",
    path: string,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set("Authorization", `Bearer ${key}`);
  }

  const entityNames = async () =>
    (
      await prisma.entity.findMany({
        where: { projectId },
        select: { name: true },
        orderBy: { name: "asc" },
      })
    ).map((entity) => entity.name);

  describe("with a signed-in session", () => {
    const routes: [
      string,
      "get" | "post" | "patch" | "delete",
      string,
      object?,
    ][] = [
      ["read the world", "get", ""],
      ["read its summary", "get", "/summary"],
      ["list entities", "get", "/entities"],
      ["read an entity", "get", "/entities/kael"],
      ["edit an entity", "patch", "/entities/kael", { summary: "Changed" }],
      ["write lore", "post", "/lore", { title: "Feast", content: "Wine." }],
      ["read the history", "get", "/history"],
      ["export the world", "get", "/export"],
      ["list API keys", "get", "/api-keys"],
      ["rename the world", "patch", "", { name: "Taken" }],
      ["delete the world", "delete", ""],
    ];

    it.each(routes)(
      "gives another account a 404 when it tries to %s",
      async (_action, method, suffix, body) => {
        const res = await as(stranger, method, `/v1/projects/${slug}${suffix}`)
          .send(body)
          .expect(404);

        expect(res.body).toEqual(NOT_FOUND);
      },
    );

    it("answers another account's request exactly as it answers a missing world", async () => {
      const missing = await as(
        owner,
        "get",
        "/v1/projects/no-such-world/entities",
      );
      const foreign = await as(
        stranger,
        "get",
        `/v1/projects/${slug}/entities`,
      );

      expect([foreign.status, foreign.body]).toEqual([
        missing.status,
        missing.body,
      ]);
    });

    it("leaves the world unchanged after another account's refused writes", async () => {
      await as(stranger, "patch", `/v1/projects/${slug}/entities/kael`)
        .send({ name: "Not Kael" })
        .expect(404);
      await as(stranger, "delete", `/v1/projects/${slug}`).expect(404);

      expect(await entityNames()).toEqual(["Kael"]);
    });

    it("lets the owner read and edit the world", async () => {
      const world = await as(owner, "get", `/v1/projects/${slug}`).expect(200);
      expect(world.body).toMatchObject({
        id: projectId,
        slug,
        name: "Saltmere",
      });

      await as(owner, "patch", `/v1/projects/${slug}/entities/kael`)
        .send({ summary: "A sailor" })
        .expect(200);
    });
  });

  describe("with a REST API key", () => {
    it("lets the owner's key read and write its world", async () => {
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, owner.userId, {
          name: "rw",
          permissions: "READ_WRITE",
        });

      await withKey(key, "get", `/v1/projects/${slug}/entities`).expect(200);
      await withKey(key, "post", `/v1/projects/${slug}/entities`)
        .send({ type: "CHARACTER", name: "Mira" })
        .expect(201);
    });

    it("refuses the owner's key on another of the owner's worlds with 403", async () => {
      const other = await module
        .get(ProjectsService)
        .create(owner.userId, { name: "Other World" });
      const { key } = await module
        .get(ApiKeysService)
        .create(other.id, owner.userId, { name: "other" });

      const res = await withKey(
        key,
        "get",
        `/v1/projects/${slug}/entities`,
      ).expect(403);
      expect(res.body.message).toBe(
        "API key does not grant access to this project",
      );
    });

    it("refuses a write with a read-only key with 403", async () => {
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, owner.userId, {
          name: "ro",
          permissions: "READ_ONLY",
        });

      const res = await withKey(
        key,
        "patch",
        `/v1/projects/${slug}/entities/kael`,
      )
        .send({ summary: "Changed" })
        .expect(403);
      expect(res.body.message).toBe("This API key is read-only");
    });

    it("refuses a key whose creator is not the owner, instead of acting as the owner", async () => {
      // A state nothing can create yet: keys are made by the owner.
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, stranger.userId, {
          name: "stray",
          permissions: "READ_WRITE",
        });

      const read = await withKey(
        key,
        "get",
        `/v1/projects/${slug}/entities`,
      ).expect(404);
      expect(read.body).toEqual(NOT_FOUND);
      await withKey(key, "post", `/v1/projects/${slug}/entities`)
        .send({ type: "CHARACTER", name: "Intruder" })
        .expect(404);

      expect(await entityNames()).toEqual(["Kael"]);
    });
  });

  describe("over MCP", () => {
    const getProject = { name: "get_project", arguments: {} };

    it("serves the owner's key", async () => {
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, owner.userId, { name: "mcp" });
      const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);

      const { status, message } = await client.rpc("tools/call", getProject);

      expect(status).toBe(200);
      expect(message?.result?.isError).toBeFalsy();
    });

    it("refuses a key whose creator is not the owner with invalid_token", async () => {
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, stranger.userId, {
          name: "stray",
          permissions: "READ_WRITE",
        });
      const client = new TestMcpClient(app, `/v1/mcp/${slug}`, key);

      const { status, headers } = await client.rpc("tools/call", {
        name: "entities",
        arguments: { create: [{ type: "CHARACTER", name: "Intruder" }] },
      });

      expect(status).toBe(401);
      expect(headers["www-authenticate"]).toContain('error="invalid_token"');
      expect(await entityNames()).toEqual(["Kael"]);
    });

    it("refuses an OAuth connection whose user is not the owner with invalid_token", async () => {
      const connections = module.get(ConnectionsService);
      const client = await prisma.oAuthClient.create({
        data: { clientId: `client-${randomUUID()}`, name: "Assistant" },
      });
      const connection = await connections.create({
        clientId: client.id,
        userId: stranger.userId,
        projectId,
        permissions: "READ_WRITE",
        resource: module.get(AppConfig).mcp.resourceUrl(slug),
      });
      const { accessToken } = await connections.issueTokens(connection.id);

      const { status, headers } = await new TestMcpClient(
        app,
        `/v1/mcp/${slug}`,
        accessToken,
      ).rpc("tools/call", getProject);

      expect(status).toBe(401);
      expect(headers["www-authenticate"]).toContain('error="invalid_token"');
    });

    it("refuses the owner's key at another world's MCP URL with invalid_token", async () => {
      const other = await module
        .get(ProjectsService)
        .create(owner.userId, { name: "Other World" });
      const { key } = await module
        .get(ApiKeysService)
        .create(other.id, owner.userId, { name: "other" });

      const { status, headers } = await new TestMcpClient(
        app,
        `/v1/mcp/${slug}`,
        key,
      ).rpc("tools/call", getProject);

      expect(status).toBe(401);
      expect(headers["www-authenticate"]).toContain('error="invalid_token"');
    });
  });

  describe("for members, while collaboration is on", () => {
    type Role = "admin GM" | "GM" | "read-only GM" | "player" | "removed";
    const routes: [
      string,
      "get" | "post" | "patch" | "delete",
      string,
      object?,
    ][] = [
      ["read entities", "get", "/entities"],
      ["edit an entity", "patch", "/entities/kael", { summary: "Changed" }],
      ["write lore", "post", "/lore", { title: "Feast", content: "Wine." }],
      ["export the world", "get", "/export"],
      ["change the visibility", "patch", "", { visibility: "UNLISTED" }],
      ["delete the world", "delete", ""],
    ];
    // Status per route above, in order.
    const expected: Record<Role, number[]> = {
      "admin GM": [200, 200, 201, 200, 200, 403],
      GM: [200, 200, 201, 403, 403, 403],
      "read-only GM": [200, 403, 403, 403, 403, 403],
      // A player reads through their visibility and edits only their own
      // characters; Kael is not theirs.
      player: [200, 403, 403, 403, 403, 403],
      removed: [404, 404, 404, 404, 404, 404],
    };

    beforeEach(() => {
      process.env.COLLABORATION_ENABLED = "true";
    });
    afterEach(() => {
      delete process.env.COLLABORATION_ENABLED;
    });

    async function member(role: Role): Promise<Session> {
      await prisma.worldMember.create({
        data: {
          projectId,
          userId: stranger.userId,
          role: role === "player" ? "PLAYER" : "AUTHOR",
          isAdmin: role === "admin GM",
          status:
            role === "removed"
              ? "REMOVED"
              : role === "read-only GM"
                ? "READ_ONLY"
                : "ACTIVE",
        },
      });
      return stranger;
    }

    it("stops a player's API key reading images, records, and MCP at once when their AI apps switch is turned off", async () => {
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFElEQVR4nGM8ISfHAAZMEIqBgQEAEy4BCM4gtFgAAAAASUVORK5CYII=",
        "base64",
      );
      const image = await as(owner, "post", `/v1/projects/${slug}/images`)
        .attach("file", png, { filename: "k.png", contentType: "image/png" })
        .expect(201);
      await as(owner, "post", `/v1/projects/${slug}/entities/kael/images`)
        .send({ imageId: image.body.id })
        .expect(201);
      const player = await prisma.worldMember.create({
        data: {
          projectId,
          userId: stranger.userId,
          role: "PLAYER",
          canConnectAi: true,
        },
      });
      const { key } = await module
        .get(ApiKeysService)
        .create(projectId, stranger.userId, {
          name: "mira",
          permissions: "READ_ONLY",
        });
      const reads = async () => [
        (await withKey(key, "get", `/v1/images/${image.body.id}`)).status,
        (await withKey(key, "get", `/v1/projects/${slug}/entities`)).status,
        (await new TestMcpClient(app, `/v1/mcp/${slug}`, key).initialize())
          .status,
      ];
      expect(await reads()).toEqual([200, 200, 200]);

      await prisma.worldMember.update({
        where: { id: player.id },
        data: { canConnectAi: false },
      });

      expect(await reads()).toEqual([404, 404, 401]);
    });

    it.each(Object.keys(expected) as Role[])(
      "gives a %s the access its role allows",
      async (role) => {
        const session = await member(role);
        const statuses: number[] = [];
        for (const [, method, suffix, body] of routes) {
          const res = await as(
            session,
            method,
            `/v1/projects/${slug}${suffix}`,
          ).send(body);
          statuses.push(res.status);
        }

        expect(statuses).toEqual(expected[role]);
      },
    );
  });
});
