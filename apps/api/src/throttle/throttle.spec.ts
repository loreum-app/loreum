import { createHash, randomBytes, randomUUID } from "crypto";
import { ConfigService } from "@nestjs/config";
import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { MetricsService } from "../observability/metrics.service";
import { SharedRedis } from "../redis/shared-redis";
import {
  cleanDatabase,
  createAuthenticatedUser,
  createTestApp,
} from "../test/helpers";
import { RedisThrottlerStorage } from "./redis-throttler-storage";

const redisUrl = () => process.env.REDIS_URL ?? "redis://localhost:6379";

function storageOn(url: string) {
  const redis = new SharedRedis(
    new AppConfig(new ConfigService({ REDIS_URL: url })),
  );
  return { redis, storage: new RedisThrottlerStorage(redis) };
}

describe("RedisThrottlerStorage", () => {
  it("counts requests from separate API processes in one window", async () => {
    const processA = storageOn(redisUrl());
    const processB = storageOn(redisUrl());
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

      expect(third).toMatchObject({ totalHits: 3, isBlocked: false });
      expect(fourth).toMatchObject({ totalHits: 4, isBlocked: true });
      expect(fourth.timeToBlockExpire).toBeGreaterThan(0);
    } finally {
      await processA.redis.quit();
      await processB.redis.quit();
    }
  });

  it("keeps a client blocked for the block duration after it passes the limit", async () => {
    const { redis, storage } = storageOn(redisUrl());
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
    const { redis, storage } = storageOn(redisUrl());
    const key = randomUUID();
    try {
      await storage.increment(key, 10_000, 5, 10_000, "short");
      const other = await storage.increment(key, 60_000, 5, 60_000, "long");

      expect(other.totalHits).toBe(1);
    } finally {
      await redis.quit();
    }
  });

  it("allows requests when Redis is unreachable", async () => {
    const { redis, storage } = storageOn("redis://127.0.0.1:1");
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

  async function apiKey(): Promise<{ authorization: string; tracker: string }> {
    const raw = `lrm_${randomBytes(24).toString("hex")}`;
    const hash = createHash("sha256").update(raw).digest("hex");
    await prisma.apiKey.create({
      data: {
        projectId,
        userId,
        name: "Key",
        keyHash: hash,
        permissions: "READ_ONLY",
      },
    });
    return {
      authorization: `Bearer ${raw}`,
      tracker: `bearer:${hash.slice(0, 32)}`,
    };
  }

  function burst(count: number, authorization: () => string) {
    return Promise.all(
      Array.from({ length: count }, () =>
        request(app.getHttpServer())
          .get("/v1/health")
          .set("Authorization", authorization())
          .then((res) => ({
            status: res.status,
            retryAfter: res.headers["retry-after"],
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

    const throttled = await app.get(MetricsService).throttled.get();
    const counted = throttled.values.find((v) => {
      const labels: Record<string, unknown> = v.labels;
      return labels.route === "/v1/health" && labels.client === "credential";
    });
    expect(counted?.value).toBeGreaterThanOrEqual(refused.length);

    const redis = app.get(SharedRedis);
    const keys = await redis.keys(`abuse:throttled:${tracker}:*`);
    const recorded = await Promise.all(keys.map((key) => redis.get(key)));
    expect(recorded.reduce((sum, n) => sum + Number(n), 0)).toBe(
      refused.length,
    );
  });

  it("limits each credential separately", async () => {
    const noisy = await apiKey();
    const quiet = await apiKey();
    await burst(30, () => noisy.authorization);

    const res = await request(app.getHttpServer())
      .get("/v1/health")
      .set("Authorization", quiet.authorization);

    expect(res.status).toBe(200);
  });

  it("throttles one IP that sends a different invalid bearer token with every request", async () => {
    const results = await burst(30, () => `Bearer lrm_${randomUUID()}`);

    // 10 a second from the one IP; a window boundary can allow 10 more.
    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(
      20,
    );
    expect(
      results.filter((r) => r.status === 429).length,
    ).toBeGreaterThanOrEqual(10);
  });

  it("keeps serving an already verified key from an IP whose bucket is exhausted by invalid tokens", async () => {
    const valid = await apiKey();
    const ip = "198.51.100.77";
    const send = (authorization: string) =>
      request(app.getHttpServer())
        .get("/v1/health")
        .set("X-Forwarded-For", ip)
        .set("Authorization", authorization);
    await app.getHttpAdapter().getInstance().set("trust proxy", true);
    try {
      expect((await send(valid.authorization)).status).toBe(200);
      await Promise.all(
        Array.from({ length: 40 }, () => send(`Bearer lrm_${randomUUID()}`)),
      );

      const invalid = await send(`Bearer lrm_${randomUUID()}`);
      const real = await send(valid.authorization);

      expect(invalid.status).toBe(429);
      expect(real.status).toBe(200);
    } finally {
      await app.getHttpAdapter().getInstance().set("trust proxy", false);
    }
  });
});
