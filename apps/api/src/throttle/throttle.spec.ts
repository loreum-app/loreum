import { randomUUID } from "crypto";
import { ConfigService } from "@nestjs/config";
import { ExecutionContext, INestApplication, UseGuards } from "@nestjs/common";
import { McpAuthGuard } from "../mcp/mcp-auth.guard";
import request from "supertest";
import { TestingModule } from "@nestjs/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { MetricsService } from "../observability/metrics.service";
import { SharedRedis } from "../redis/shared-redis";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { TestMcpClient } from "../test/mcp-client";
import type { Request } from "express";
import { ClientIdentity } from "./client-identity";
import { LiveCredentials } from "./live-credentials";
import { RedisThrottlerStorage } from "./redis-throttler-storage";

const redisUrl = () => process.env.REDIS_URL ?? "redis://localhost:6379";

async function storageOn(url: string, waitForConnection = true) {
  const redis = new SharedRedis(
    new AppConfig(new ConfigService({ REDIS_URL: url })),
  );
  if (waitForConnection) await redis.whenReady(5000);
  const metrics = new MetricsService();
  return {
    redis,
    metrics,
    storage: new RedisThrottlerStorage(redis, metrics),
  };
}

describe("RedisThrottlerStorage", () => {
  it("counts requests from separate API processes in one window", async () => {
    const processA = await storageOn(redisUrl());
    const processB = await storageOn(redisUrl());
    const key = randomUUID();
    try {
      await processA.storage.increment(key, 10_000, 3, 10_000, "short");
      await processB.storage.increment(key, 10_000, 3, 10_000, "short");
      const third = await processA.storage.increment(
        key,
        10_000,
        3,
        10_000,
        "short",
      );
      const fourth = await processB.storage.increment(
        key,
        10_000,
        3,
        10_000,
        "short",
      );

      expect(third).toEqual({
        totalHits: 3,
        timeToExpire: 10,
        isBlocked: false,
        timeToBlockExpire: 0,
      });
      expect(fourth).toEqual({
        totalHits: 4,
        timeToExpire: 10,
        isBlocked: true,
        timeToBlockExpire: 10,
      });
    } finally {
      await processA.redis.quit();
      await processB.redis.quit();
    }
  });

  it("keeps a client blocked for the block duration after it passes the limit", async () => {
    const { redis, storage } = await storageOn(redisUrl());
    const key = randomUUID();
    try {
      await storage.increment(key, 10_000, 1, 10_000, "short");
      await storage.increment(key, 10_000, 1, 10_000, "short");
      const later = await storage.increment(key, 10_000, 1, 10_000, "short");

      expect(later.isBlocked).toBe(true);
    } finally {
      await redis.quit();
    }
  });

  it("keeps separate counters for each limit window of one client", async () => {
    const { redis, storage } = await storageOn(redisUrl());
    const key = randomUUID();
    try {
      await storage.increment(key, 10_000, 5, 10_000, "short");
      const other = await storage.increment(key, 60_000, 5, 60_000, "long");

      expect(other.totalHits).toBe(1);
    } finally {
      await redis.quit();
    }
  });

  it("allows requests when Redis is unreachable, and counts each one it could not check", async () => {
    const { redis, storage, metrics } = await storageOn(
      "redis://127.0.0.1:1",
      false,
    );
    try {
      const result = await storage.increment(
        randomUUID(),
        1000,
        1,
        1000,
        "short",
      );

      expect(result).toEqual({
        totalHits: 0,
        timeToExpire: 0,
        isBlocked: false,
        timeToBlockExpire: 0,
      });
      const failures = await metrics.rateLimitStorageFailures.get();
      expect(failures.values[0]?.value).toBe(1);
    } finally {
      redis.disconnect();
    }
  });

  it("decides a request's bucket and limits without waiting while Redis is unreachable", async () => {
    const { redis, storage } = await storageOn("redis://127.0.0.1:1", false);
    // has() reads only Redis; the database is never asked.
    const identity = new ClientIdentity(
      new LiveCredentials({} as PrismaService, redis),
    );
    class Routes {
      handler() {}
    }
    UseGuards(McpAuthGuard)(Routes);
    const route = {
      getClass: () => Routes,
      getHandler: () => Routes.prototype.handler,
    } as unknown as ExecutionContext;
    try {
      const started = performance.now();
      for (let i = 0; i < 20; i++) {
        const req = {
          ip: "203.0.113.1",
          headers: { authorization: `Bearer lrm_${randomUUID()}` },
        } as unknown as Request;
        const tracker = await identity.trackerOf(req, route);
        for (const name of ["short", "medium", "long"]) {
          await storage.increment(tracker, 1000, 10, 1000, name);
        }
      }
      const perRequestMs = (performance.now() - started) / 20;

      // With a queued or timed-out command this was over a second each.
      expect(perRequestMs).toBeLessThan(10);
    } finally {
      redis.disconnect();
    }
  });
});

describe("Rate limiting (integration)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let module: TestingModule;
  let projectId: string;
  let userId: string;
  const throttleSetting = process.env.THROTTLE_DISABLED;
  // Counters in Redis outlive a run, so each run has its own network.
  const run = randomUUID().slice(0, 4);

  beforeAll(async () => {
    ({ app, prisma, module } = await createTestApp());
    await cleanDatabase(prisma);
    const auth = await createAuthenticatedUser(prisma, module);
    userId = auth.user.id;
    projectId = (
      await prisma.project.create({
        data: { name: "Limit World", slug: "limit-world", ownerId: userId },
      })
    ).id;
    process.env.THROTTLE_DISABLED = "false";
  });

  afterAll(async () => {
    process.env.THROTTLE_DISABLED = throttleSetting;
    await cleanDatabase(prisma);
    await app.close();
  });

  // A person can have a limited number of keys in one world.
  afterEach(() => prisma.apiKey.deleteMany());

  /** A route that an API key signs in to. */
  const KEY_ROUTE = "/v1/projects/limit-world/tags";

  /** A new key of `owner` for their world, by default the first user's. */
  async function apiKey(
    owner = { userId, projectId },
  ): Promise<{ authorization: string; tracker: string }> {
    const { key: raw } = await app
      .get(ApiKeysService)
      .create(owner.projectId, owner.userId, {
        name: "Key",
        permissions: "READ_ONLY",
      });
    return {
      authorization: `Bearer ${raw}`,
      tracker: `user:${owner.userId}`,
    };
  }

  /** Someone who has sent nothing yet, and their world. */
  async function ownerOfNewWorld(slug: string) {
    const { user } = await createAuthenticatedUser(prisma, module, {
      email: `${slug}@example.com`,
    });
    const world = await prisma.project.create({
      data: { name: slug, slug, ownerId: user.id },
    });
    return { userId: user.id, projectId: world.id };
  }

  function burst(count: number, authorization: () => string, path = KEY_ROUTE) {
    return Promise.all(
      Array.from({ length: count }, () =>
        request(app.getHttpServer())
          .get(path)
          .set("Authorization", authorization())
          .then((res) => ({
            status: res.status,
            retryAfter: res.headers["retry-after"],
            body: res.body as unknown,
          })),
      ),
    );
  }

  it("refuses a credential that exceeds the per-second limit with Retry-After, and counts the refusals", async () => {
    const { authorization, tracker } = await apiKey();

    const results = await burst(30, () => authorization);

    const allowed = results.filter((r) => r.status === 200).length;
    const refused = results.filter((r) => r.status === 429);
    // 10 a second; a window boundary during the burst can allow up to 10 more.
    expect(allowed).toBeGreaterThanOrEqual(10);
    expect(allowed).toBeLessThanOrEqual(20);
    expect(refused.length).toBe(30 - allowed);
    expect(refused.every((r) => Number(r.retryAfter) >= 1)).toBe(true);
    expect(refused.map((r) => r.body)).toEqual(
      refused.map(() => ({
        statusCode: 429,
        error: "rate_limited",
        message: "You're doing that too quickly. Wait a moment and try again.",
      })),
    );

    const throttled = await app.get(MetricsService).throttled.get();
    const counted = throttled.values.find((v) => {
      const labels: Record<string, unknown> = v.labels;
      return (
        labels.route === "/v1/projects/:projectSlug/tags" &&
        labels.client === "credential"
      );
    });
    expect(counted?.value).toBeGreaterThanOrEqual(refused.length);

    const redis = app.get(SharedRedis);
    const keys = await redis.keys(`abuse:throttled:${tracker}:*`);
    const recorded = await Promise.all(keys.map((key) => redis.get(key)));
    expect(recorded.reduce((sum, n) => sum + Number(n), 0)).toBe(
      refused.length,
    );
  });

  it("limits a person's searches over MCP as tightly as in the workspace, across the search tools and their keys", async () => {
    const keys = await Promise.all([apiKey(), apiKey()]);
    const clients = keys.map(
      ({ authorization }) =>
        new TestMcpClient(
          app,
          "/v1/mcp/limit-world",
          authorization.replace("Bearer ", ""),
        ),
    );

    const answers = await Promise.all(
      Array.from({ length: 30 }, (_, at) =>
        clients[at % 2]!.call(at % 3 ? "search_project" : "search", {
          query: "tide",
        }),
      ),
    );
    const other = await clients[0]!.call("get_project", {});

    const refused = answers.filter((answer) => !answer.ok);
    // 8 a second; a window boundary during the burst can allow 8 more.
    expect(30 - refused.length).toBeGreaterThanOrEqual(8);
    expect(30 - refused.length).toBeLessThanOrEqual(16);
    expect(new Set(refused.map(({ text }) => text))).toEqual(
      new Set([expect.stringContaining("Too many searches")]),
    );
    expect(other.ok).toBe(true);
  });

  it("limits each person's credentials separately from other people's", async () => {
    const noisy = await apiKey();
    const quiet = await apiKey(await ownerOfNewWorld("quiet-world"));
    await burst(30, () => noisy.authorization);

    const res = await request(app.getHttpServer())
      .get("/v1/projects/quiet-world/tags")
      .set("Authorization", quiet.authorization);

    expect(res.status).toBe(200);
  });

  it("gives one person's keys one allowance between them", async () => {
    const keys = await Promise.all(Array.from({ length: 30 }, () => apiKey()));
    let at = 0;

    const results = await burst(30, () => keys[at++]!.authorization);

    // 10 a second; a window boundary during the burst can allow 10 more.
    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(
      20,
    );
  });

  it.each([
    ["a route that takes no key", "/v1/health", false],
    ["a request that its session signs in", KEY_ROUTE, true],
  ])(
    "counts %s against the sender's address, whatever keys it sends",
    async (_case, path, withSession) => {
      const ip = `198.51.100.${withSession ? 91 : 92}`;
      const { cookie } = await createAuthenticatedUser(prisma, module, {
        email: `${randomUUID()}@example.com`,
      });
      const keys = await Promise.all(
        Array.from({ length: 30 }, () => apiKey()),
      );

      const statuses = await Promise.all(
        keys.map(({ authorization }) =>
          request(app.getHttpServer())
            .get(path)
            .set("X-Forwarded-For", ip)
            .set("Authorization", authorization)
            .set(withSession ? { Cookie: cookie } : {})
            .then((res) => res.status),
        ),
      );

      expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(
        10,
      );
      const redis = app.get(SharedRedis);
      expect(await redis.keys(`abuse:throttled:${ip}:*`)).not.toEqual([]);
    },
  );

  it("counts addresses of one IPv6 network together", async () => {
    const statuses = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        request(app.getHttpServer())
          .get("/v1/health")
          .set("X-Forwarded-For", `2001:db8:7:${run}::${i + 1}`)
          .then((res) => res.status),
      ),
    );

    expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(20);
  });

  it("throttles one IP that sends a different invalid bearer token with every request", async () => {
    const results = await burst(30, () => `Bearer lrm_${randomUUID()}`);

    // 10 a second from the one IP; a window boundary can allow 10 more.
    expect(results.filter((r) => r.status === 401).length).toBeLessThanOrEqual(
      20,
    );
    expect(
      results.filter((r) => r.status === 429).length,
    ).toBeGreaterThanOrEqual(10);
  });

  it("serves a key issued while its IP's bucket is exhausted by invalid tokens", async () => {
    const ip = "198.51.100.77";
    const send = (authorization: string) =>
      request(app.getHttpServer())
        .get("/v1/projects/late-key-world/tags")
        .set("X-Forwarded-For", ip)
        .set("Authorization", authorization);
    // The keys of one person share an allowance, which other tests here use up.
    const owner = await ownerOfNewWorld("late-key-world");
    // The test client connects from loopback, a trusted proxy by default,
    // so X-Forwarded-For names the client.
    {
      await Promise.all(
        Array.from({ length: 40 }, () => send(`Bearer lrm_${randomUUID()}`)),
      );
      const valid = await apiKey(owner);

      const invalid = await send(`Bearer lrm_${randomUUID()}`);
      const real = await send(valid.authorization);

      expect(invalid.status).toBe(429);
      expect(real.status).toBe(200);
    }
  });

  describe("server-side callers on loopback", () => {
    let worldPath: string;

    beforeAll(async () => {
      const world = await prisma.project.create({
        data: {
          name: "Open World",
          slug: "open-limit-world",
          ownerId: userId,
          visibility: "PUBLIC",
        },
      });
      worldPath = `/v1/worlds/${world.slug}`;
    });

    function burstWith(
      count: number,
      headers: Record<string, string>,
      path = "/v1/health",
    ) {
      return Promise.all(
        Array.from({ length: count }, () =>
          request(app.getHttpServer()).get(path).set(headers),
        ),
      ).then((responses) => responses.map((res) => res.status));
    }

    it("refuses a visitor whose forwarded reads of one wiki page pass their own limit, and serves another visitor", async () => {
      // The test client connects from loopback, as the web app's server does.
      const hammering = await burstWith(
        40,
        { "X-Forwarded-For": "198.51.100.10" },
        worldPath,
      );
      const other = await request(app.getHttpServer())
        .get(worldPath)
        .set("X-Forwarded-For", "198.51.100.11");

      // 10 a second; a window boundary during the burst can allow 10 more.
      expect(hammering.filter((s) => s === 200).length).toBeLessThanOrEqual(20);
      expect(hammering.filter((s) => s !== 200 && s !== 429)).toEqual([]);
      expect(other.status).toBe(200);
    });

    it("limits the web server's own address when it forwards no visitor", async () => {
      const statuses = await burstWith(40, {});

      expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(20);
    });
  });
});

describe("Rate limiting behind an untrusted peer (integration)", () => {
  let app: INestApplication;
  const throttleSetting = process.env.THROTTLE_DISABLED;
  const trustSetting = process.env.TRUST_PROXY;

  beforeAll(async () => {
    // Only a documentation address is trusted, so the test client's
    // loopback connection is an ordinary client.
    process.env.TRUST_PROXY = "192.0.2.1";
    ({ app } = await createTestApp());
    process.env.THROTTLE_DISABLED = "false";
  });

  afterAll(async () => {
    process.env.THROTTLE_DISABLED = throttleSetting;
    process.env.TRUST_PROXY = trustSetting;
    await app.close();
  });

  it("ignores the visitor address an untrusted peer forwards", async () => {
    // Were the addresses believed, each request would have its own bucket.
    const statuses = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        request(app.getHttpServer())
          .get("/v1/health")
          .set("X-Forwarded-For", `198.51.100.${100 + i}`)
          .then((res) => res.status),
      ),
    );

    // 10 a second from the one peer; a window boundary can allow 10 more.
    expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(20);
    expect(statuses.filter((s) => s !== 200 && s !== 429)).toEqual([]);
  });
});
