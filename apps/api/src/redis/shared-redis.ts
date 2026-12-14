import {
  Global,
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import Redis from "ioredis";
import { AppConfig } from "../config/app.config";

const STARTUP_WAIT_MS = 5000;

/**
 * A Redis connection for request-path features (rate limits, the live
 * credential set, abuse counters). Startup waits briefly for it. After that,
 * commands are never queued: while the connection is down they fail at once,
 * and a slow Redis fails them after one second, so an outage costs those
 * features and never stalls requests. Callers check `ready` to skip a call
 * that would fail. The job queue keeps its own connection.
 */
@Injectable()
export class SharedRedis
  extends Redis
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger("SharedRedis");

  constructor(config: AppConfig) {
    super(config.redis.url, {
      maxRetriesPerRequest: 1,
      commandTimeout: 1000,
      enableOfflineQueue: false,
    });
    this.on("error", () => undefined);
  }

  get ready(): boolean {
    return this.status === "ready";
  }

  async onModuleInit() {
    if (!(await this.whenReady(STARTUP_WAIT_MS))) {
      this.logger.error(
        "Redis is not reachable; rate limits are off until it is.",
      );
    }
  }

  /** Resolves true once connected, or false after `timeoutMs`. */
  whenReady(timeoutMs: number): Promise<boolean> {
    if (this.ready) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (ready: boolean) => {
        clearTimeout(timer);
        this.off("ready", onReady);
        resolve(ready);
      };
      const onReady = () => done(true);
      const timer = setTimeout(() => done(false), timeoutMs);
      this.once("ready", onReady);
    });
  }

  async onModuleDestroy() {
    await this.quit().catch(() => undefined);
  }
}

@Global()
@Module({ providers: [SharedRedis], exports: [SharedRedis] })
export class SharedRedisModule {}
