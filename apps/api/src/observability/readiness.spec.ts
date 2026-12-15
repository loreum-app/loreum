import { INestApplication } from "@nestjs/common";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PrismaService } from "../prisma/prisma.service";
import type { QueueWorkerGate } from "../queue/queue-worker-gate";
import type { SharedRedis } from "../redis/shared-redis";
import { createTestApp } from "../test/helpers";
import { MetricsService } from "./metrics.service";
import { CHECK_TIMEOUT_MS, RESULT_REUSE_MS, Readiness } from "./readiness";

/** Answers as a working client does. */
const answers = () => Promise.resolve("ok");
/** Fails as pg does when Postgres refuses connections. */
const refused = () => Promise.reject(new Error("connect ECONNREFUSED"));
/** Never answers, as a server that accepted the connection and hung. */
const hangs = () => new Promise<never>(() => undefined);

function readinessWith(clients: {
  postgres?: () => Promise<unknown>;
  redis?: () => Promise<unknown>;
  workersRunning?: boolean;
}) {
  const prisma = { $queryRaw: clients.postgres ?? answers };
  const redis = { ping: clients.redis ?? answers };
  const workers = {
    workersAsIntended: () => clients.workersRunning ?? true,
  };
  return new Readiness(
    prisma as unknown as PrismaService,
    redis as unknown as SharedRedis,
    workers as unknown as QueueWorkerGate,
    new MetricsService(),
  );
}

describe("Readiness", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is ready when Postgres and Redis answer and the workers run", async () => {
    expect(await readinessWith({}).check()).toEqual({
      ready: true,
      checks: { postgres: true, redis: true, queue_workers: true },
    });
  });

  it("is not ready when Postgres refuses connections", async () => {
    expect(await readinessWith({ postgres: refused }).check()).toEqual({
      ready: false,
      checks: { postgres: false, redis: true, queue_workers: true },
    });
  });

  it("is not ready when Redis is unreachable", async () => {
    expect(await readinessWith({ redis: refused }).check()).toEqual({
      ready: false,
      checks: { postgres: true, redis: false, queue_workers: true },
    });
  });

  it("counts a dependency that does not answer in time as down", async () => {
    vi.useFakeTimers();
    const result = readinessWith({ postgres: hangs }).check();

    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS);

    expect(await result).toEqual({
      ready: false,
      checks: { postgres: false, redis: true, queue_workers: true },
    });
  });

  it("is not ready when a queue worker has stopped", async () => {
    expect(await readinessWith({ workersRunning: false }).check()).toEqual({
      ready: false,
      checks: { postgres: true, redis: true, queue_workers: false },
    });
  });

  it("reuses a result briefly, then checks again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let postgres = answers;
    const readiness = readinessWith({ postgres: () => postgres() });

    await readiness.check();
    postgres = refused;
    const reused = await readiness.check();
    vi.setSystemTime(Date.now() + RESULT_REUSE_MS);
    const fresh = await readiness.check();

    expect(reused.ready).toBe(true);
    expect(fresh.ready).toBe(false);
  });
});

describe("GET /v1/ready (integration)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("answers 200 while every dependency answers", async () => {
    const res = await request(app.getHttpServer()).get("/v1/ready").expect(200);

    expect(res.body).toEqual({ status: "ready" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("answers 503 without naming the failed dependency when Postgres is down", async () => {
    // Past the reuse window of any earlier answer.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + RESULT_REUSE_MS });
    vi.spyOn(app.get(PrismaService), "$queryRaw").mockRejectedValue(
      new Error("connect ECONNREFUSED 127.0.0.1:5432"),
    );

    const res = await request(app.getHttpServer()).get("/v1/ready").expect(503);

    expect(res.body).toEqual({ status: "unavailable" });
  });
});
