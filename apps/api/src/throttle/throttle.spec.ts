import { randomUUID } from "crypto";
import { ConfigService } from "@nestjs/config";
import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppConfig } from "../config/app.config";
import { trackerOf } from "../common/utils/tracker";
import { MetricsService } from "../observability/metrics.service";
import { SharedRedis } from "../redis/shared-redis";
import { createTestApp } from "../test/helpers";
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
  const throttleSetting = process.env.THROTTLE_DISABLED;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    process.env.THROTTLE_DISABLED = "false";
  });

  afterAll(async () => {
    process.env.THROTTLE_DISABLED = throttleSetting;
    await app.close();
  });

  it("refuses a credential that exceeds the per-second limit with Retry-After, and counts the refusals", async () => {
    const authorization = `Bearer lrm_${randomUUID()}`;

    const statuses = await Promise.all(
      Array.from({ length: 30 }, () =>
        request(app.getHttpServer())
          .get("/v1/health")
          .set("Authorization", authorization)
          .then((res) => ({
            status: res.status,
            retryAfter: res.headers["retry-after"],
          })),
      ),
    );

    const allowed = statuses.filter((r) => r.status === 200).length;
    const refused = statuses.filter((r) => r.status === 429);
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

    const tracker = trackerOf({ headers: { authorization }, ip: "::1" });
    const redis = app.get(SharedRedis);
    const keys = await redis.keys(`abuse:throttled:${tracker}:*`);
    const recorded = await Promise.all(keys.map((key) => redis.get(key)));
    expect(recorded.reduce((sum, n) => sum + Number(n), 0)).toBe(
      refused.length,
    );
  });

  it("limits each credential separately", async () => {
    const noisy = `Bearer lrm_${randomUUID()}`;
    await Promise.all(
      Array.from({ length: 30 }, () =>
        request(app.getHttpServer())
          .get("/v1/health")
          .set("Authorization", noisy),
      ),
    );

    const quiet = await request(app.getHttpServer())
      .get("/v1/health")
      .set("Authorization", `Bearer lrm_${randomUUID()}`);

    expect(quiet.status).toBe(200);
  });
});
