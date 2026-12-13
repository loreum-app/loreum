import { Global, Injectable, Module, OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import { AppConfig } from "../config/app.config";

/**
 * A Redis connection for request-path features (rate limits, abuse counters).
 * Commands wait for the connection at startup, but fail after one second when
 * Redis is slow or down, so an outage costs those features and never stalls
 * requests for long. The job queue keeps its own connection.
 */
@Injectable()
export class SharedRedis extends Redis implements OnModuleDestroy {
  constructor(config: AppConfig) {
    super(config.redis.url, {
      maxRetriesPerRequest: 1,
      commandTimeout: 1000,
    });
    this.on("error", () => undefined);
  }

  async onModuleDestroy() {
    await this.quit().catch(() => undefined);
  }
}

@Global()
@Module({ providers: [SharedRedis], exports: [SharedRedis] })
export class SharedRedisModule {}
