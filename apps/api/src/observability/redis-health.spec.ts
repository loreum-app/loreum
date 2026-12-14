import { EventEmitter } from "events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SharedRedis } from "../redis/shared-redis";
import type { OperatorAlerts } from "./operator-alerts";
import { MetricsService } from "./metrics.service";
import { REDIS_OUTAGE_ALERT_MS, RedisHealth } from "./redis-health";

describe("RedisHealth", () => {
  let redis: EventEmitter & { ready: boolean };
  let metrics: MetricsService;
  let sent: string[];
  let forgotten: string[];
  let direct: boolean[];
  let health: RedisHealth;

  beforeEach(() => {
    vi.useFakeTimers();
    // Stands in for the connection: the same events, and `ready`.
    redis = Object.assign(new EventEmitter(), { ready: true });
    metrics = new MetricsService();
    sent = [];
    forgotten = [];
    direct = [];
    const alerts = {
      forget: (key: string) => {
        forgotten.push(key);
      },
      raise: (
        _key: string,
        message: string,
        options?: { direct?: boolean },
      ) => {
        sent.push(message);
        direct.push(options?.direct === true);
      },
    };
    health = new RedisHealth(
      redis as unknown as SharedRedis,
      metrics,
      alerts as unknown as OperatorAlerts,
    );
    health.onModuleInit();
  });

  afterEach(() => {
    health.onModuleDestroy();
    vi.useRealTimers();
  });

  const up = async () => (await metrics.redisUp.get()).values[0]?.value;

  it("sends one alert for an outage that lasts, and one when Redis is back", async () => {
    redis.ready = false;
    redis.emit("close");
    expect(await up()).toBe(0);

    vi.advanceTimersByTime(REDIS_OUTAGE_ALERT_MS);
    // Reconnect attempts keep closing; they are the same outage.
    redis.emit("close");
    redis.emit("close");
    vi.advanceTimersByTime(REDIS_OUTAGE_ALERT_MS * 3);
    redis.ready = true;
    redis.emit("ready");

    expect(sent).toEqual([
      "Redis has been unreachable for 30 seconds. Rate limits and abuse counters are off until it is back.",
      "Redis is reachable again. Rate limits and abuse counters are back on.",
    ]);
    expect(await up()).toBe(1);
    // Sent directly, not through the email queue kept in Redis.
    expect(direct).toEqual([true, true]);
    // A later outage in the same hour is a new event and alerts again.
    expect(forgotten).toEqual(["redis reachable again", "redis unreachable"]);
  });

  it("stays quiet about a blip shorter than the alert delay", async () => {
    redis.ready = false;
    redis.emit("close");
    vi.advanceTimersByTime(REDIS_OUTAGE_ALERT_MS - 1000);
    redis.ready = true;
    redis.emit("ready");
    vi.advanceTimersByTime(REDIS_OUTAGE_ALERT_MS * 2);

    expect(sent).toEqual([]);
    expect(await up()).toBe(1);
  });
});
