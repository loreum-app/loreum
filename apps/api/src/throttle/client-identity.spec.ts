import { createHash, randomBytes, randomUUID } from "crypto";
import { INestApplication } from "@nestjs/common";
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

const bucketOf = (token: string) => `bearer:${sha256(token).slice(0, 32)}`;

const requestFrom = (ip: string, authorization?: string) =>
  ({ ip, headers: { authorization } }) as unknown as Request;

describe("ClientIdentity (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let identity: ClientIdentity;
  let apiKeys: ApiKeysService;
  let connections: ConnectionsService;
  let userId: string;
  let projectId: string;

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

  const trackerFor = (ip: string, token?: string) =>
    identity.trackerOf(requestFrom(ip, token && `Bearer ${token}`));

  it("gives a valid API key its own bucket, whatever IP it comes from", async () => {
    const { key } = await apiKey();

    expect(await trackerFor("203.0.113.1", key)).toBe(bucketOf(key));
    expect(await trackerFor("198.51.100.9", key)).toBe(bucketOf(key));
  });

  it("gives a valid OAuth access token its own bucket", async () => {
    const { accessToken } = await oauthConnection();

    expect(await trackerFor("203.0.113.1", accessToken)).toBe(
      bucketOf(accessToken),
    );
  });

  it("keeps two valid credentials in separate buckets", async () => {
    const [a, b] = [await apiKey(), await apiKey()];

    expect(await trackerFor("203.0.113.1", a.key)).not.toBe(
      await trackerFor("203.0.113.1", b.key),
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
    expect(await trackerFor("203.0.113.1", key)).toBe(bucketOf(key));

    await apiKeys.revoke(id, projectId);

    expect(await trackerFor("203.0.113.1", key)).toBe("203.0.113.1");
  });

  it("moves an OAuth token to the IP's bucket when its connection is revoked", async () => {
    const { connectionId, accessToken } = await oauthConnection();
    expect(await trackerFor("203.0.113.1", accessToken)).toBe(
      bucketOf(accessToken),
    );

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

    it("gives a key issued in the middle of the flood its own bucket at once", async () => {
      await flood(50);
      const { key } = await apiKey();

      const tracker = await trackerFor(ip, key);
      await flood(50);

      expect(tracker).toBe(bucketOf(key));
      expect(await trackerFor(ip, key)).toBe(bucketOf(key));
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
      expect(await trackerFor("203.0.113.1", revokedElsewhere)).toBe(
        bucketOf(revokedElsewhere),
      );

      await app.get(LiveCredentials).rebuild();

      expect(await trackerFor("203.0.113.1", unrecorded)).toBe(
        bucketOf(unrecorded),
      );
      expect(await trackerFor("203.0.113.1", revokedElsewhere)).toBe(
        "203.0.113.1",
      );
    });
  });
});
