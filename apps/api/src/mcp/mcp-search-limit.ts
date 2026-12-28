import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { RedisThrottlerStorage } from "../throttle/redis-throttler-storage";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";

export const TOO_MANY_MCP_SEARCHES =
  "Too many searches in a short time. Wait a few seconds, then search again.";

/**
 * Applies the workspace search's rate limits to the tools that search. The
 * limits of the MCP endpoint count requests of every kind and are higher. A
 * person's keys and connections share one count.
 */
@Injectable()
export class McpSearchLimit {
  constructor(private readonly storage: RedisThrottlerStorage) {}

  /** Counts one search, and throws when it is over a limit. */
  async count(userId: string): Promise<void> {
    if (process.env.THROTTLE_DISABLED === "true") return;
    for (const [window, { limit, ttl }] of Object.entries(
      THROTTLE_TIERS.search,
    )) {
      const { isBlocked } = await this.storage.increment(
        `mcp-search:${userId}`,
        ttl,
        limit,
        ttl,
        window,
      );
      if (isBlocked) {
        throw new HttpException(
          TOO_MANY_MCP_SEARCHES,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
  }
}
