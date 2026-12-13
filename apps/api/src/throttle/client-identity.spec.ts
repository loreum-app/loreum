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
import { ConnectionsService } from "../oauth/connections.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { ClientIdentity } from "./client-identity";

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const requestFrom = (ip: string, authorization?: string) =>
  ({ ip, headers: { authorization } }) as unknown as Request;

describe("ClientIdentity (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let identity: ClientIdentity;
  let userId: string;
  let projectId: string;

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
  });

  afterAll(async () => {
    await cleanDatabase(prisma);
    await app.close();
  });

  beforeEach(async () => {
    await cleanDatabase(prisma);
    // A new instance per test: its caches must not carry over.
    identity = new ClientIdentity(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    userId = auth.user.id;
    const project = await prisma.project.create({
      data: { name: "Identity World", slug: "identity-world", ownerId: userId },
    });
    projectId = project.id;
  });

  async function apiKey(
    overrides: { revokedAt?: Date; expiresAt?: Date } = {},
  ): Promise<string> {
    const raw = `lrm_${randomBytes(24).toString("hex")}`;
    await prisma.apiKey.create({
      data: {
        projectId,
        userId,
        name: "Key",
        keyHash: sha256(raw),
        permissions: "READ_ONLY",
        ...overrides,
      },
    });
    return raw;
  }

  async function oauthToken(revoked = false): Promise<string> {
    const client = await prisma.oAuthClient.create({
      data: { clientId: `client-${randomUUID()}`, name: "Assistant" },
    });
    const connections = app.get(ConnectionsService);
    const connection = await connections.create({
      clientId: client.id,
      userId,
      projectId,
      permissions: "READ_ONLY",
      resource: "https://api.example.test/v1/mcp/identity-world",
    });
    if (revoked) {
      await prisma.mcpConnection.update({
        where: { id: connection.id },
        data: { revokedAt: new Date() },
      });
    }
    return (await connections.issueTokens(connection.id)).accessToken;
  }

  it("gives a valid API key its own bucket, whatever IP it comes from", async () => {
    const key = await apiKey();

    const first = await identity.trackerOf(
      requestFrom("203.0.113.1", `Bearer ${key}`),
    );
    const second = await identity.trackerOf(
      requestFrom("198.51.100.9", `Bearer ${key}`),
    );

    expect(first).toBe(`bearer:${sha256(key).slice(0, 32)}`);
    expect(second).toBe(first);
  });

  it("gives a valid OAuth access token its own bucket", async () => {
    const token = await oauthToken();

    const tracker = await identity.trackerOf(
      requestFrom("203.0.113.1", `Bearer ${token}`),
    );

    expect(tracker).toBe(`bearer:${sha256(token).slice(0, 32)}`);
  });

  it("keeps two valid credentials in separate buckets", async () => {
    const [a, b] = [await apiKey(), await apiKey()];

    const trackers = await Promise.all(
      [a, b].map((key) =>
        identity.trackerOf(requestFrom("203.0.113.1", `Bearer ${key}`)),
      ),
    );

    expect(trackers[0]).not.toBe(trackers[1]);
  });

  it.each([
    ["an API key that does not exist", () => `lrm_${randomUUID()}`],
    ["an OAuth token that does not exist", () => `lrma_${randomUUID()}`],
    ["a token with no known prefix", () => randomUUID()],
  ])("counts %s against the client's IP", async (_label, makeToken) => {
    const tracker = await identity.trackerOf(
      requestFrom("203.0.113.1", `Bearer ${makeToken()}`),
    );

    expect(tracker).toBe("203.0.113.1");
  });

  it("counts a revoked API key against the client's IP", async () => {
    const key = await apiKey({ revokedAt: new Date() });

    expect(
      await identity.trackerOf(requestFrom("203.0.113.1", `Bearer ${key}`)),
    ).toBe("203.0.113.1");
  });

  it("counts an expired API key against the client's IP", async () => {
    const key = await apiKey({ expiresAt: new Date(Date.now() - 1000) });

    expect(
      await identity.trackerOf(requestFrom("203.0.113.1", `Bearer ${key}`)),
    ).toBe("203.0.113.1");
  });

  it("counts a revoked OAuth connection's token against the client's IP", async () => {
    const token = await oauthToken(true);

    expect(
      await identity.trackerOf(requestFrom("203.0.113.1", `Bearer ${token}`)),
    ).toBe("203.0.113.1");
  });

  it("counts requests without a credential against the client's IP", async () => {
    expect(await identity.trackerOf(requestFrom("203.0.113.1"))).toBe(
      "203.0.113.1",
    );
  });

  describe("during a flood of made-up tokens from one IP", () => {
    const ip = "203.0.113.1";
    let clock: number;

    beforeEach(() => {
      clock = Date.now();
      vi.spyOn(Date, "now").mockImplementation(() => clock);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const flood = async (count: number) => {
      const trackers: string[] = [];
      for (let i = 0; i < count; i++) {
        trackers.push(
          await identity.trackerOf(
            requestFrom(ip, `Bearer lrm_${randomUUID()}`),
          ),
        );
      }
      return trackers;
    };

    it("limits the database lookups the IP can cause, and counts the tokens against the IP", async () => {
      const lookup = vi.spyOn(prisma.apiKey, "findUnique");

      const trackers = await flood(100);

      expect(lookup).toHaveBeenCalledTimes(5);
      expect(trackers.every((tracker) => tracker === ip)).toBe(true);
    });

    it("keeps a verified key in its own bucket without a lookup", async () => {
      const key = await apiKey();
      await identity.trackerOf(requestFrom(ip, `Bearer ${key}`));
      await flood(100);
      const lookup = vi.spyOn(prisma.apiKey, "findUnique");

      const tracker = await identity.trackerOf(
        requestFrom(ip, `Bearer ${key}`),
      );

      expect(tracker).toBe(`bearer:${sha256(key).slice(0, 32)}`);
      expect(lookup).not.toHaveBeenCalled();
    });

    it("verifies a new key from the IP once the lookup budget refills", async () => {
      await flood(100);
      const key = await apiKey();

      const whileExhausted = await identity.trackerOf(
        requestFrom(ip, `Bearer ${key}`),
      );
      clock += 1000;
      const afterRefill = await identity.trackerOf(
        requestFrom(ip, `Bearer ${key}`),
      );

      expect(whileExhausted).toBe(ip);
      expect(afterRefill).toBe(`bearer:${sha256(key).slice(0, 32)}`);
    });

    it("looks a repeated made-up token up once", async () => {
      const lookup = vi.spyOn(prisma.apiKey, "findUnique");
      const token = `lrm_${randomUUID()}`;

      for (let i = 0; i < 5; i++) {
        await identity.trackerOf(requestFrom(ip, `Bearer ${token}`));
      }

      expect(lookup).toHaveBeenCalledTimes(1);
    });
  });
});
