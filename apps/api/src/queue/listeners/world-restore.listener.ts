import { InjectQueue } from "@nestjs/bullmq";
import { Injectable } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { Queue } from "bullmq";
import {
  WORLD_RESTORE_JOB_EVENT,
  type WorldRestoreJob,
} from "../../world-restore/world-restore-events";

/** Queues the next step of a restore. */
@Injectable()
export class WorldRestoreListener {
  constructor(@InjectQueue("world-restore") private queue: Queue) {}

  // The request takes its change back when the job can't be queued.
  @OnEvent(WORLD_RESTORE_JOB_EVENT, { suppressErrors: false })
  async handleRestoreJob(job: WorldRestoreJob): Promise<void> {
    await this.queue.add(job.name, job, { attempts: 2 });
  }
}
