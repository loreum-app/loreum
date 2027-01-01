import { InjectQueue } from "@nestjs/bullmq";
import { Injectable } from "@nestjs/common";
import type { Queue } from "bullmq";
import type { WorldRestoreJob } from "./world-restore-events";

/** The jobs that work on restores. */
@Injectable()
export class RestoreJobs {
  constructor(
    @InjectQueue("world-restore")
    private readonly queue: Queue<WorldRestoreJob>,
  ) {}

  /**
   * The restores that a job works on, or will. BullMQ reads all four lists in
   * one script, so a job that starts meanwhile is always in one of them.
   */
  async underWay(): Promise<ReadonlySet<string>> {
    const jobs = await this.queue.getJobs([
      "active",
      "waiting",
      "delayed",
      "prioritized",
    ]);
    // A job can be deleted while they are read.
    return new Set(jobs.flatMap((job) => (job ? [job.data.restoreId] : [])));
  }
}
