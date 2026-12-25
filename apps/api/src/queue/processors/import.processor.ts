import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import type { Job } from "bullmq";
import type { ImportJob } from "../../imports/import-events";
import { ImportsService } from "../../imports/imports.service";

/**
 * Reads the files of imports and saves confirmed ones. Two at a time: each
 * can use a processor core and hundreds of megabytes of memory. A job that
 * runs again after a crash goes on where the last one stopped.
 * QueueWorkerGate starts the worker (autorun: false).
 */
@Processor("imports", { concurrency: 2, autorun: false })
export class ImportProcessor extends WorkerHost {
  private readonly logger = new Logger(ImportProcessor.name);

  constructor(private imports: ImportsService) {
    super();
  }

  async process(job: Job<ImportJob>): Promise<void> {
    this.logger.log(`Processing import job: ${job.name} (${job.id})`);
    switch (job.name) {
      case "read-import":
        await this.imports.read(job.data.importId);
        break;
      case "save-import":
        await this.imports.runSave(job.data.importId);
        break;
      default:
        this.logger.warn(`Unknown import job: ${job.name}`);
    }
  }

  @OnWorkerEvent("failed")
  async onFailed(job: Job<ImportJob> | undefined, error: Error) {
    if (!job) return;
    this.logger.error(
      `Import job failed: ${job.name} (${job.id}), try ${job.attemptsMade}: ${error.message}`,
      error.stack,
    );
    if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
    try {
      await this.imports.giveUp(job.data);
    } catch (failure) {
      this.logger.error(
        `Could not tell the author that import ${job.data.importId} failed: ${(failure as Error).message}`,
      );
    }
  }
}
