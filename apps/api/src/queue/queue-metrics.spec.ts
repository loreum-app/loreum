import type { Queue } from "bullmq";
import { describe, expect, it } from "vitest";
import { MetricsService } from "../observability/metrics.service";
import type { OperatorAlerts } from "../observability/operator-alerts";
import type { QueueWorkerGate } from "./queue-worker-gate";
import { FAILED_JOBS_ALERT_THRESHOLD, QueueMetrics } from "./queue-metrics";

describe("QueueMetrics.checkFailedJobs", () => {
  function metricsWith(
    failed: Record<string, number>,
    workers: QueueWorkerGate["state"] = "running",
  ) {
    const raised: [string, string][] = [];
    const queue = (name: string) =>
      ({ name, getFailedCount: async () => failed[name] ?? 0 }) as Queue;
    const alerts = {
      raise: (key: string, message: string) => raised.push([key, message]),
    };
    const metrics = new QueueMetrics(
      new MetricsService(),
      alerts as unknown as OperatorAlerts,
      { state: workers } as QueueWorkerGate,
      queue("notifications"),
      queue("search-index"),
      queue("maintenance"),
      queue("imports"),
      queue("import-saves"),
      queue("world-restore"),
    );
    return { metrics, raised };
  }

  it("alerts for a queue whose failed jobs reach the threshold", async () => {
    const { metrics, raised } = metricsWith({
      maintenance: FAILED_JOBS_ALERT_THRESHOLD,
      notifications: 12,
    });

    await metrics.checkFailedJobs();

    expect(raised).toEqual([
      [
        "failed jobs in maintenance",
        "The maintenance queue holds 1000 jobs that failed every try (alert at 1000; past 10000 the oldest are dropped). Their errors are in the API log.",
      ],
    ]);
  });

  it("stays quiet in the idle blue/green slot, whose workers are paused", async () => {
    const { metrics, raised } = metricsWith(
      { maintenance: FAILED_JOBS_ALERT_THRESHOLD },
      "paused",
    );

    await metrics.checkFailedJobs();

    expect(raised).toEqual([]);
  });

  it("stays quiet below the threshold", async () => {
    const { metrics, raised } = metricsWith({
      maintenance: FAILED_JOBS_ALERT_THRESHOLD - 1,
    });

    await metrics.checkFailedJobs();

    expect(raised).toEqual([]);
  });
});
