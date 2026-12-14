import { InjectQueue } from "@nestjs/bullmq";
import { Injectable, OnModuleInit } from "@nestjs/common";
import { Gauge } from "@prometheus-io/client";
import { Queue } from "bullmq";
import { MetricsService } from "../observability/metrics.service";

// A scrape must not wait on Redis: a count it cannot get in time is left out.
const COUNT_TIMEOUT_MS = 1000;

/**
 * Publishes loreum_queue_failed_jobs: jobs each queue gave up on, which stay
 * in its failed set (the dead-letter queue) until removed.
 */
@Injectable()
export class QueueMetrics implements OnModuleInit {
  constructor(
    private readonly metrics: MetricsService,
    @InjectQueue("notifications") private readonly notifications: Queue,
    @InjectQueue("search-index") private readonly searchIndex: Queue,
    @InjectQueue("maintenance") private readonly maintenance: Queue,
  ) {}

  onModuleInit() {
    const queues = [this.notifications, this.searchIndex, this.maintenance];
    new Gauge({
      name: "loreum_queue_failed_jobs",
      help: "Jobs in each queue's failed set: given up on after their last try.",
      labelNames: ["queue"],
      registers: [this.metrics.registry],
      async collect() {
        this.reset();
        for (const queue of queues) {
          const count = await Promise.race([
            queue.getFailedCount(),
            new Promise<null>((resolve) =>
              setTimeout(() => resolve(null), COUNT_TIMEOUT_MS).unref(),
            ),
          ]).catch(() => null);
          if (count !== null) this.set({ queue: queue.name }, count);
        }
      },
    });
  }
}
