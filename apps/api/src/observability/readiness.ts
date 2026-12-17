import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { Gauge } from "@prometheus-io/client";
import { PrismaService } from "../prisma/prisma.service";
import { QueueWorkerGate } from "../queue/queue-worker-gate";
import { SharedRedis } from "../redis/shared-redis";
import { MetricsService } from "./metrics.service";

export const READINESS_CHECKS = ["postgres", "redis", "queue_workers"] as const;
export type ReadinessCheck = (typeof READINESS_CHECKS)[number];

export interface ReadinessResult {
  ready: boolean;
  checks: Record<ReadinessCheck, boolean>;
}

/** A dependency that has not answered in this time counts as down. */
export const CHECK_TIMEOUT_MS = 2000;
/**
 * A result is reused for this long, so frequent or concurrent requests to
 * the public readiness route cost one round of checks.
 */
export const RESULT_REUSE_MS = 5000;

/**
 * Whether this API process can serve requests: Postgres answers a query,
 * Redis answers PING, and the queue workers are running, or paused by the
 * blue/green gate in the idle slot. The result is
 * served at GET /v1/ready for an external uptime checker, and published as
 * loreum_readiness_check for alert rules. Which check failed is logged when
 * the result changes and kept out of the public response.
 */
@Injectable()
export class Readiness implements OnModuleInit {
  private readonly logger = new Logger(Readiness.name);
  private latest?: { at: number; result: Promise<ReadinessResult> };
  private lastFailed: ReadinessCheck[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: SharedRedis,
    private readonly workers: QueueWorkerGate,
    private readonly metrics: MetricsService,
  ) {}

  onModuleInit() {
    const check = () => this.check();
    new Gauge({
      name: "loreum_readiness_check",
      help: "1 while a dependency this process needs answers (postgres, redis, queue_workers), 0 otherwise.",
      labelNames: ["check"],
      registers: [this.metrics.registry],
      async collect() {
        const { checks } = await check();
        for (const name of READINESS_CHECKS) {
          this.set({ check: name }, checks[name] ? 1 : 0);
        }
      },
    });
  }

  check(): Promise<ReadinessResult> {
    const now = Date.now();
    if (this.latest && now - this.latest.at < RESULT_REUSE_MS) {
      return this.latest.result;
    }
    const result = this.run();
    this.latest = { at: now, result };
    return result;
  }

  private async run(): Promise<ReadinessResult> {
    const [postgres, redis] = await Promise.all([
      passes(this.prisma.$queryRaw`SELECT 1`),
      passes(this.redis.ping()),
    ]);
    const checks = {
      postgres,
      redis,
      queue_workers: this.workers.workersAsIntended(),
    };
    this.logChange(checks);
    return { ready: Object.values(checks).every(Boolean), checks };
  }

  private logChange(checks: Record<ReadinessCheck, boolean>) {
    const failed = READINESS_CHECKS.filter((name) => !checks[name]);
    if (failed.join() === this.lastFailed.join()) return;
    this.lastFailed = failed;
    if (failed.length) {
      this.logger.warn(`Not ready; failing checks: ${failed.join(", ")}`);
    } else {
      this.logger.log("Ready: every check passes again");
    }
  }
}

/** Whether `answer` resolves within CHECK_TIMEOUT_MS. */
async function passes(answer: PromiseLike<unknown>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
  });
  try {
    // A rejection after the timeout is handled here too, so it is not
    // reported as unhandled.
    const outcome = Promise.resolve(answer).then(
      () => true,
      () => false,
    );
    return await Promise.race([outcome, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
