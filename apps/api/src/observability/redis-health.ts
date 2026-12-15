import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { SharedRedis } from "../redis/shared-redis";
import { OperatorAlerts } from "./operator-alerts";
import { MetricsService } from "./metrics.service";

/** How long Redis must stay unreachable before an alert goes out. */
export const REDIS_OUTAGE_ALERT_MS = 30_000;

/**
 * Watches the shared Redis connection: the loreum_redis_up gauge follows it,
 * and an outage that lasts REDIS_OUTAGE_ALERT_MS sends one alert, then one
 * more when Redis is back. While it is down, rate limits allow every request
 * (see RedisThrottlerStorage), so the alert says so. Each API process alerts
 * for itself.
 */
@Injectable()
export class RedisHealth implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private down = false;
  private alerted = false;

  constructor(
    private readonly redis: SharedRedis,
    private readonly metrics: MetricsService,
    private readonly alerts: OperatorAlerts,
  ) {}

  onModuleInit() {
    this.redis.on("ready", this.onUp);
    this.redis.on("close", this.onDown);
    if (this.redis.ready) this.onUp();
    else this.onDown();
  }

  onModuleDestroy() {
    clearTimeout(this.timer);
    this.redis.off("ready", this.onUp);
    this.redis.off("close", this.onDown);
  }

  private readonly onDown = () => {
    this.metrics.redisUp.set(0);
    if (this.down) return;
    this.down = true;
    this.timer = setTimeout(() => {
      this.alerted = true;
      this.alerts.forget("redis reachable again");
      // Sent directly: the email queue is kept in the Redis that is down.
      this.alerts.raise(
        "redis unreachable",
        `Redis has been unreachable for ${REDIS_OUTAGE_ALERT_MS / 1000} seconds. Rate limits and abuse counters are off until it is back.`,
        { direct: true },
      );
    }, REDIS_OUTAGE_ALERT_MS);
    this.timer.unref();
  };

  private readonly onUp = () => {
    this.metrics.redisUp.set(1);
    clearTimeout(this.timer);
    this.down = false;
    if (this.alerted) {
      this.alerted = false;
      // A later outage is a new event, so it alerts even within the hour.
      this.alerts.forget("redis unreachable");
      this.alerts.raise(
        "redis reachable again",
        "Redis is reachable again. Rate limits and abuse counters are back on.",
        { direct: true },
      );
    }
  };
}
