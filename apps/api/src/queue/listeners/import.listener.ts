import { InjectQueue } from "@nestjs/bullmq";
import { Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { Queue } from "bullmq";
import { IMPORT_JOB_EVENT, type ImportJob } from "../../imports/import-events";

/** Queues the next step of an import. */
@Injectable()
export class ImportListener {
  constructor(
    @InjectQueue("imports") private readsQueue: Queue,
    @InjectQueue("import-saves") private savesQueue: Queue,
  ) {}

  // An import whose job can't be queued would wait forever, so the error goes
  // back to the request, which then takes its change back.
  @OnEvent(IMPORT_JOB_EVENT, { suppressErrors: false })
  async handleImportJob(job: ImportJob): Promise<void> {
    const queue =
      job.name === "read-import" ? this.readsQueue : this.savesQueue;
    await queue.add(job.name, job);
  }
}
