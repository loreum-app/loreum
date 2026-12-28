import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import type { Job } from "bullmq";
import type { ImportJob } from "../../imports/import-events";
import { ImportsService } from "../../imports/imports.service";

/**
 * Each job can use a core and hundreds of megabytes of memory. Reading is
 * quick, so one at a time is enough; a save can take many minutes, so a second
 * one goes on beside it.
 */
const READS = { concurrency: 1, autorun: false };
const SAVES = { concurrency: 2, autorun: false };

/**
 * Runs the steps of imports. A job that runs again after a crash goes on where
 * the last one stopped. QueueWorkerGate starts the workers (autorun: false).
 */
abstract class ImportJobProcessor extends WorkerHost {
  private readonly logger = new Logger(this.constructor.name);

  constructor(protected imports: ImportsService) {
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
      case "undo-import":
        await this.imports.runUndo(job.data.importId);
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

/** Reads the files of imports. */
@Processor("imports", READS)
export class ImportProcessor extends ImportJobProcessor {
  constructor(imports: ImportsService) {
    super(imports);
  }
}

/**
 * Saves confirmed imports and undoes saved ones. Both can take many minutes,
 * so they have a queue of their own, and nobody waits for them to have a file
 * read.
 */
@Processor("import-saves", SAVES)
export class ImportSaveProcessor extends ImportJobProcessor {
  constructor(imports: ImportsService) {
    super(imports);
  }
}
