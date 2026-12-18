import { Injectable, Logger } from "@nestjs/common";
import { ThrottlerStorage } from "@nestjs/throttler";
import type { ThrottlerStorageRecord } from "@nestjs/throttler/dist/throttler-storage-record.interface";
import { MetricsService } from "../observability/metrics.service";
import { SharedRedis } from "../redis/shared-redis";

// One round trip, atomic across API processes. A window starts at the first
// hit and its counter expires with it (a fixed window). Going over the limit
// blocks the key for the block duration, as the in-memory storage does.
const INCREMENT = `
local blocked = redis.call('PTTL', KEYS[2])
if blocked > 0 then
  return {tonumber(redis.call('GET', KEYS[1]) or '0'), redis.call('PTTL', KEYS[1]), 1, blocked}
end
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if hits > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  return {hits, ttl, 1, tonumber(ARGV[3])}
end
return {hits, ttl, 0, 0}
`;

// Adds ARGV[1] unless that would pass the limit ARGV[3]; the window
// (ARGV[2] ms) starts with the first count.
const RESERVE = `
local hits = redis.call('INCRBY', KEYS[1], ARGV[1])
if hits == tonumber(ARGV[1]) then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
if hits > tonumber(ARGV[3]) then
  redis.call('DECRBY', KEYS[1], ARGV[1])
  return 0
end
return 1
`;

const FAILURE_LOG_INTERVAL_MS = 60_000;

/**
 * Request counters shared by every API process. The default in-memory storage
 * gives each process its own counters, so N processes allow N times the limit.
 *
 * If Redis is unreachable, requests are allowed rather than refused: a Redis
 * outage must not take the API down, and the failure is logged once a minute.
 * @nestjs/throttler-storage-redis is not used because its peer range stops at
 * Nest 11.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger("Throttle");
  private lastFailureLog = 0;

  constructor(
    private readonly redis: SharedRedis,
    private readonly metrics: MetricsService,
  ) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const hitsKey = `throttle:${throttlerName}:${key}`;
    try {
      if (!this.redis.ready) throw new Error("Redis is not connected");
      const [totalHits, ttlMs, blocked, blockMs] = (await this.redis.eval(
        INCREMENT,
        2,
        hitsKey,
        `${hitsKey}:block`,
        ttl,
        limit,
        blockDuration,
      )) as [number, number, number, number];
      return {
        totalHits,
        timeToExpire: Math.max(0, Math.ceil(ttlMs / 1000)),
        isBlocked: blocked === 1,
        timeToBlockExpire: blocked === 1 ? Math.ceil(blockMs / 1000) : 0,
      };
    } catch (error) {
      this.metrics.rateLimitStorageFailures.inc();
      this.logFailure(error);
      return {
        totalHits: 0,
        timeToExpire: 0,
        isBlocked: false,
        timeToBlockExpire: 0,
      };
    }
  }

  /**
   * Counts `amount` against `key`'s limit in one atomic step, or nothing
   * when that would take it over the limit (then returns false). The window
   * is fixed: it starts at the first count and lasts `ttlMs`. Like
   * increment, allows when Redis is unavailable.
   */
  async reserve(
    key: string,
    amount: number,
    ttlMs: number,
    limit: number,
    throttlerName: string,
  ): Promise<boolean> {
    try {
      if (!this.redis.ready) throw new Error("Redis is not connected");
      const reserved = (await this.redis.eval(
        RESERVE,
        1,
        `throttle:${throttlerName}:${key}`,
        amount,
        ttlMs,
        limit,
      )) as number;
      return reserved === 1;
    } catch (error) {
      this.metrics.rateLimitStorageFailures.inc();
      this.logFailure(error);
      return true;
    }
  }

  private logFailure(error: unknown) {
    const now = Date.now();
    if (now - this.lastFailureLog < FAILURE_LOG_INTERVAL_MS) return;
    this.lastFailureLog = now;
    this.logger.error(
      `Rate limit storage unavailable, allowing requests: ${(error as Error).message}`,
    );
  }
}
