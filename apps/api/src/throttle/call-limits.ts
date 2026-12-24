import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { MetricsService } from "../observability/metrics.service";
import { RedisThrottlerStorage } from "./redis-throttler-storage";
import { THROTTLE_TIERS } from "./throttle-tiers";

/**
 * Applies a route's rate limit to a call that isn't a route of its own: an MCP
 * tool, whose requests otherwise count only against the wider MCP limit.
 */
@Injectable()
export class CallLimits {
  constructor(
    private storage: RedisThrottlerStorage,
    private metrics: MetricsService,
  ) {}

  /** Counts a call by `caller`, or refuses it with 429 past the limit. */
  async count(
    tierName: keyof typeof THROTTLE_TIERS,
    caller: string,
  ): Promise<void> {
    if (process.env.THROTTLE_DISABLED === "true") return;
    for (const [window, { ttl, limit }] of Object.entries(
      THROTTLE_TIERS[tierName],
    )) {
      const { isBlocked, timeToBlockExpire } = await this.storage.increment(
        `${tierName}:${caller}`,
        ttl,
        limit,
        ttl,
        window,
      );
      if (!isBlocked) continue;
      this.metrics.throttled.inc({ route: tierName, client: "credential" });
      const seconds = Math.max(1, timeToBlockExpire);
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: "rate_limited",
          message: `Too many calls. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
