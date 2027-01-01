import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { type Job, UnrecoverableError } from "bullmq";
import type { WorldRestoreJob } from "../../world-restore/world-restore-events";
import { WorldRestoreService } from "../../world-restore/world-restore.service";

/**
 * Works out previews of restores and restores worlds, one at a time: each can
 * hold hundreds of megabytes of history. QueueWorkerGate starts the worker
 * (autorun: false), in the API or in a process of its own (restore-worker.ts).
 *
 * Reading that much history can keep the process from renewing the job's lock
 * for a while. A job whose lock ran out would be run a second time.
 */
@Processor("world-restore", {
  concurrency: 1,
  autorun: false,
  lockDuration: 2 * 60_000,
})
export class WorldRestoreProcessor extends WorkerHost {
  private readonly logger = new Logger(WorldRestoreProcessor.name);

  constructor(private restores: WorldRestoreService) {
    super();
  }

  async process(job: Job<WorldRestoreJob>): Promise<void> {
    this.logger.log(`Processing restore job: ${job.name} (${job.id})`);
    switch (job.name) {
      case "plan-restore":
        return this.restores.runPlan(job.data.restoreId);
      case "apply-restore":
        return this.restores.runApply(job.data.restoreId);
      default:
        this.logger.warn(`Unknown restore job: ${job.name}`);
    }
  }

  @OnWorkerEvent("failed")
  async onFailed(job: Job<WorldRestoreJob> | undefined, error: Error) {
    if (!job) return;
    this.logger.error(
      `Restore job failed: ${job.name} (${job.id}), try ${job.attemptsMade}: ${error.message}`,
      error.stack,
    );
    // BullMQ itself fails a job whose process stopped twice.
    const isLast =
      error instanceof UnrecoverableError ||
      job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!isLast) return;
    try {
      await this.restores.giveUp(job.data, error);
    } catch (failure) {
      this.logger.error(
        `Could not tell the author that restore ${job.data.restoreId} failed: ${(failure as Error).message}`,
      );
    }
  }
}
