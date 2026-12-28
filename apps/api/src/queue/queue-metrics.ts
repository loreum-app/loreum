import { InjectQueue } from "@nestjs/bullmq";
import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Gauge } from "@prometheus-io/client";
import { Queue } from "bullmq";
import { MetricsService } from "../observability/metrics.service";
import { OperatorAlerts } from "../observability/operator-alerts";
import { QueueWorkerGate } from "./queue-worker-gate";
import { FAILED_JOB_RETENTION } from "./retry-ladder";

// A scrape must not wait on Redis: a count it cannot get in time is left out.
const COUNT_TIMEOUT_MS = 1000;
/** Failed jobs in one queue that raise an alert, well below the cap. */
export const FAILED_JOBS_ALERT_THRESHOLD = 1_000;
const CHECK_INTERVAL_MS = 10 * 60_000;

/** Job states counted in loreum_queue_jobs. */
const BACKLOG_STATES = ["waiting", "active", "delayed"] as const;

/**
 * Publishes loreum_queue_jobs, each queue's jobs waiting to run, running, and
 * delayed (scheduled, or waiting for a retry), and loreum_queue_failed_jobs:
 * jobs each queue gave up on, which stay in its failed set (the dead-letter
 * queue) until removed. Every ten minutes
 * it also raises an operator alert for a queue holding
 * FAILED_JOBS_ALERT_THRESHOLD or more, so a pile-up is noticed before the
 * failed set's count limit drops the oldest; the alert layer sends one an
 * hour per queue. Only a process whose queue workers run checks, so the idle
 * blue/green slot does not send the same alert again.
 */
@Injectable()
export class QueueMetrics implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly metrics: MetricsService,
    private readonly alerts: OperatorAlerts,
    private readonly workers: QueueWorkerGate,
    @InjectQueue("notifications") private readonly notifications: Queue,
    @InjectQueue("search-index") private readonly searchIndex: Queue,
    @InjectQueue("maintenance") private readonly maintenance: Queue,
    @InjectQueue("imports") private readonly imports: Queue,
    @InjectQueue("import-saves") private readonly importSaves: Queue,
    @InjectQueue("world-restore") private readonly worldRestore: Queue,
  ) {}

  private get queues(): Queue[] {
    return [
      this.notifications,
      this.searchIndex,
      this.maintenance,
      this.imports,
      this.importSaves,
      this.worldRestore,
    ];
  }

  onModuleInit() {
    const queues = this.queues;
    new Gauge({
      name: "loreum_queue_failed_jobs",
      help: "Jobs in each queue's failed set: given up on after their last try.",
      labelNames: ["queue"],
      registers: [this.metrics.registry],
      async collect() {
        this.reset();
        for (const queue of queues) {
          const count = await failedCount(queue);
          if (count !== null) this.set({ queue: queue.name }, count);
        }
      },
    });
    new Gauge({
      name: "loreum_queue_jobs",
      help: "Jobs in each queue by state: waiting to run, running, or delayed until a set time.",
      labelNames: ["queue", "state"],
      registers: [this.metrics.registry],
      async collect() {
        this.reset();
        for (const queue of queues) {
          const counts = await withinTimeout(
            queue.getJobCounts(...BACKLOG_STATES),
          );
          if (counts === null) continue;
          for (const state of BACKLOG_STATES) {
            this.set({ queue: queue.name, state }, counts[state] ?? 0);
          }
        }
      },
    });
    this.timer = setInterval(
      () => void this.checkFailedJobs(),
      CHECK_INTERVAL_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Raises an alert for each queue at or past the threshold. */
  async checkFailedJobs(): Promise<void> {
    if (this.workers.state !== "running") return;
    for (const queue of this.queues) {
      const count = await failedCount(queue);
      if (count === null || count < FAILED_JOBS_ALERT_THRESHOLD) continue;
      this.alerts.raise(
        `failed jobs in ${queue.name}`,
        `The ${queue.name} queue holds ${count} jobs that failed every try (alert at ${FAILED_JOBS_ALERT_THRESHOLD}; past ${FAILED_JOB_RETENTION.count} the oldest are dropped). Their errors are in the API log.`,
      );
    }
  }
}

/** A queue's failed-set size, or null when Redis does not answer in time. */
function failedCount(queue: Queue): Promise<number | null> {
  return withinTimeout(queue.getFailedCount());
}

/** The answer, or null when Redis fails or does not answer in time. */
async function withinTimeout<T>(answer: Promise<T>): Promise<T | null> {
  return Promise.race([
    answer,
    new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), COUNT_TIMEOUT_MS).unref(),
    ),
  ]).catch(() => null);
}
