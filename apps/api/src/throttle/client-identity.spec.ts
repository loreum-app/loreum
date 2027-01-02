import { createHash, randomBytes, randomUUID } from "crypto";
import {
  ExecutionContext,
  INestApplication,
  Type,
  UseGuards,
} from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import type { Request } from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { ApiKeyAuthGuard } from "../auth/guards/api-key-auth.guard";
import { McpAuthGuard } from "../mcp/mcp-auth.guard";
import { ConnectionsService } from "../oauth/connections.service";
import { PrismaService } from "../prisma/prisma.service";
import { ProjectsService } from "../projects/projects.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { ClientIdentity } from "./client-identity";
import { LiveCredentials } from "./live-credentials";
import { WorldAccessService } from "../world-access/world-access.service";

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const requestFrom = (ip: string, authorization?: string, session?: string) =>
  ({
    ip,
    headers: { authorization },
    cookies: session ? { auth_token: session } : {},
  }) as unknown as Request;

/** A route behind the given guard, as the rate limiter sees it. */
function routeBehind(guard?: Type): ExecutionContext {
  class Routes {
    handler() {}
  }
  if (guard) UseGuards(guard)(Routes);
  return {
    getClass: () => Routes,
    getHandler: () => Routes.prototype.handler,
  } as unknown as ExecutionContext;
}
const WORLD_ROUTE = routeBehind(ApiKeyAuthGuard);
const MCP_ROUTE = routeBehind(McpAuthGuard);

describe("ClientIdentity (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let identity: ClientIdentity;
  let apiKeys: ApiKeysService;
  let connections: ConnectionsService;
  let userId: string;
  let projectId: string;
  let person: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    identity = app.get(ClientIdentity);
    apiKeys = app.get(ApiKeysService);
    connections = app.get(ConnectionsService);
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    userId = auth.user.id;
    person = `user:${userId}`;
    const project = await prisma.project.create({
      data: { name: "Identity World", slug: "identity-world", ownerId: userId },
    });
    projectId = project.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function apiKey(expiresAt?: string) {
    return apiKeys.create(projectId, userId, {
      name: "Key",
      permissions: "READ_ONLY",
      expiresAt,
    });
  }

  async function oauthConnection() {
    const client = await prisma.oAuthClient.create({
      data: { clientId: `client-${randomUUID()}`, name: "Assistant" },
    });
    const connection = await connections.create({
      clientId: client.id,
      userId,
      projectId,
      permissions: "READ_ONLY",
      resource: "https://api.example.test/v1/mcp/identity-world",
    });
    const { accessToken } = await connections.issueTokens(connection.id);
    return { connectionId: connection.id, accessToken };
  }

  const trackerFor = (ip: string, token?: string, route = MCP_ROUTE) =>
    identity.trackerOf(requestFrom(ip, token && `Bearer ${token}`), route);

  it("counts a valid API key against the person who made it, whatever IP it comes from", async () => {
    const { key } = await apiKey();

    expect(await trackerFor("203.0.113.1", key)).toBe(person);
    expect(await trackerFor("198.51.100.9", key)).toBe(person);
  });

  it("counts all of a person's keys and connections together", async () => {
    const [a, b] = [await apiKey(), await apiKey()];
    const { accessToken } = await oauthConnection();

    expect([
      await trackerFor("203.0.113.1", a.key),
      await trackerFor("203.0.113.1", b.key),
      await trackerFor("203.0.113.1", accessToken),
    ]).toEqual([person, person, person]);
  });

  it("counts two people's keys apart", async () => {
    const { key } = await apiKey();
    const other = await createAuthenticatedUser(prisma, module, {
      email: "other@example.com",
    });
    const theirs = await apiKeys.create(projectId, other.user.id, {
      name: "Key",
    });

    expect(await trackerFor("203.0.113.1", key)).toBe(person);
    expect(await trackerFor("203.0.113.1", theirs.key)).toBe(
      `user:${other.user.id}`,
    );
  });

  it("counts a valid API key against the client's IP on a route that takes no keys", async () => {
    const { key } = await apiKey();

    expect(await trackerFor("203.0.113.1", key, routeBehind())).toBe(
      "203.0.113.1",
    );
    expect(
      await trackerFor("203.0.113.1", key, routeBehind(JwtAuthGuard)),
    ).toBe("203.0.113.1");
  });

  it("counts a request that its session signs in against the client's IP, except on the MCP endpoint, which takes no session", async () => {
    const { key } = await apiKey();
    const withSession = () =>
      requestFrom("203.0.113.1", `Bearer ${key}`, "session-token");

    expect(await identity.trackerOf(withSession(), WORLD_ROUTE)).toBe(
      "203.0.113.1",
    );
    expect(await identity.trackerOf(withSession(), MCP_ROUTE)).toBe(person);
  });

  it("counts an OAuth token against the client's IP on a route that takes API keys only", async () => {
    const { accessToken } = await oauthConnection();

    expect(await trackerFor("203.0.113.1", accessToken, WORLD_ROUTE)).toBe(
      "203.0.113.1",
    );
  });

  it.each([
    ["an API key that does not exist", () => `lrm_${randomUUID()}`],
    ["an OAuth token that does not exist", () => `lrma_${randomUUID()}`],
    ["a token with no known prefix", () => randomUUID()],
  ])("counts %s against the client's IP", async (_label, makeToken) => {
    expect(await trackerFor("203.0.113.1", makeToken())).toBe("203.0.113.1");
  });

  it("counts requests without a credential against the client's IP", async () => {
    expect(await trackerFor("203.0.113.1")).toBe("203.0.113.1");
  });

  it("moves an API key to the IP's bucket when it is revoked", async () => {
    const { id, key } = await apiKey();
    expect(await trackerFor("203.0.113.1", key)).toBe(person);

    await apiKeys.revoke(id, projectId);

    expect(await trackerFor("203.0.113.1", key)).toBe("203.0.113.1");
  });

  it("moves an OAuth token to the IP's bucket when its connection is revoked", async () => {
    const { connectionId, accessToken } = await oauthConnection();
    expect(await trackerFor("203.0.113.1", accessToken)).toBe(person);

    await connections.revoke(connectionId);

    expect(await trackerFor("203.0.113.1", accessToken)).toBe("203.0.113.1");
  });

  it("moves a project's keys and tokens to the IP's bucket when the project is deleted", async () => {
    const { key } = await apiKey();
    const { accessToken } = await oauthConnection();

    const viewer = await app
      .get(WorldAccessService)
      .resolve("identity-world", { userId }, "owner");
    await app.get(ProjectsService).delete(viewer);

    expect(await trackerFor("203.0.113.1", key)).toBe("203.0.113.1");
    expect(await trackerFor("203.0.113.1", accessToken)).toBe("203.0.113.1");
  });

  it("counts an expired API key against the client's IP", async () => {
    const { key } = await apiKey(new Date(Date.now() - 1000).toISOString());

    expect(await trackerFor("203.0.113.1", key)).toBe("203.0.113.1");
  });

  describe("during a flood of made-up tokens from one IP", () => {
    const ip = "203.0.113.1";

    const flood = async (count: number) => {
      const trackers = new Set<string>();
      for (let i = 0; i < count; i++) {
        trackers.add(await trackerFor(ip, `lrm_${randomUUID()}`));
        trackers.add(await trackerFor(ip, `lrma_${randomUUID()}`));
      }
      return trackers;
    };

    it("counts every token against the IP without a database query", async () => {
      const keyLookup = vi.spyOn(prisma.apiKey, "findUnique");
      const tokenLookup = vi.spyOn(prisma.oAuthAccessToken, "findUnique");

      const trackers = await flood(100);

      expect([...trackers]).toEqual([ip]);
      expect(keyLookup).not.toHaveBeenCalled();
      expect(tokenLookup).not.toHaveBeenCalled();
    });

    it("counts a key issued in the middle of the flood against its person at once", async () => {
      await flood(50);
      const { key } = await apiKey();

      const tracker = await trackerFor(ip, key);
      await flood(50);

      expect(tracker).toBe(person);
      expect(await trackerFor(ip, key)).toBe(person);
    });
  });

  describe("rebuilding the set from the database", () => {
    it("adds a credential whose issue was not recorded and drops one revoked without being recorded", async () => {
      const unrecorded = `lrm_${randomBytes(24).toString("hex")}`;
      await prisma.apiKey.create({
        data: {
          projectId,
          userId,
          name: "Written elsewhere",
          keyHash: sha256(unrecorded),
          permissions: "READ_ONLY",
        },
      });
      const { id, key: revokedElsewhere } = await apiKey();
      await prisma.apiKey.update({
        where: { id },
        data: { revokedAt: new Date(Date.now() - 5 * 60_000) },
      });
      expect(await trackerFor("203.0.113.1", unrecorded)).toBe("203.0.113.1");
      expect(await trackerFor("203.0.113.1", revokedElsewhere)).toBe(person);

      await app.get(LiveCredentials).rebuild();

      expect(await trackerFor("203.0.113.1", unrecorded)).toBe(person);
      expect(await trackerFor("203.0.113.1", revokedElsewhere)).toBe(
        "203.0.113.1",
      );
    });
  });
});
